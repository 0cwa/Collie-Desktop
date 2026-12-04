// Copyright 2017 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { CircularBuffer } from 'cirbuf';
import { randomUUID } from 'node:crypto';
import type { BrowserWindow, IpcMainEvent } from 'electron';
import { app, ipcMain as ipc } from 'electron';
import readFirstLine from 'firstline';
import lodash from 'lodash';
import {
  createReadStream,
  mkdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { read as readLastLines } from 'read-last-lines';
import split2 from 'split2';

import type { LoggerType } from '../types/Logging.std.ts';
import * as Errors from '../types/errors.std.ts';
import { createRotatingPinoDest } from '../util/rotatingPinoDest.node.ts';
import { redactAll } from '../util/privacy.node.ts';

import { setPinoDestination, log, setOnLogCallback } from './log.std.ts';

import type { FetchLogIpcData, LogEntryType } from './shared.std.ts';
import { LogLevel, isLogEntry } from './shared.std.ts';
import { isProduction } from '../util/version.std.ts';
import { SECOND } from '../util/durations/index.std.ts';

const { filter, flatten, map, pick, sortBy } = lodash;

const MAX_LOG_LINES = 300_000;

let isInitialized = false;
let shouldRestart = false;

export async function initialize(
  getMainWindow: () => undefined | BrowserWindow,
  shouldSaveLogsToDisk = true
): Promise<LoggerType> {
  if (isInitialized) {
    throw new Error('Already called initialize!');
  }
  isInitialized = true;

  if (!isProduction(app.getVersion())) {
    setOnLogCallback((level, logLine, msgPrefix) => {
      if (level >= LogLevel.Error) {
        getMainWindow()?.webContents.send(
          'logging-error',
          `${msgPrefix ?? ''}${logLine}`
        );
      }
    });
  }

  const basePath = app.getPath('userData');
  const logPath = join(basePath, 'logs');
  const rotatingStream = await createLogDestination(
    logPath,
    shouldSaveLogsToDisk
  );
  if (rotatingStream != null) {
    const onClose = () => {
      isInitialized = false;

      if (shouldRestart) {
        void initialize(getMainWindow, shouldSaveLogsToDisk);
      }
    };

    rotatingStream.on('close', onClose);
    rotatingStream.on('error', onClose);

    setPinoDestination(rotatingStream, redactAll);
  } else {
    setPinoDestination(undefined, redactAll);
  }

  ipc.removeHandler('delete-all-logs');
  ipc.handle('delete-all-logs', async () => {
    // Restart logging when the streams will close
    shouldRestart = true;

    try {
      await deleteAllLogs(logPath);
    } catch (error) {
      log.error(`Problem deleting all logs: ${Errors.toLogFormat(error)}`);
    }
  });

  return log;
}

// Exported for testing to verify that disabled startup has no filesystem side
// effects and does not create a rotating destination.
export async function createLogDestination(
  logPath: string,
  shouldSaveLogsToDisk: boolean
): Promise<ReturnType<typeof createRotatingPinoDest> | undefined> {
  if (!shouldSaveLogsToDisk) {
    return undefined;
  }

  mkdirSync(logPath, { recursive: true });

  try {
    await cleanupLogs(logPath);
  } catch (error) {
    const errorString =
      'Failed to clean logs; deleting all. ' +
      `Error: ${Errors.toLogFormat(error)}`;
    // oxlint-disable-next-line no-console
    console.error(errorString);
    await deleteAllLogs(logPath);
    mkdirSync(logPath, { recursive: true });

    // If we want this log entry to persist on disk, we need to wait until we've
    //   set up our logging infrastructure.
    setTimeout(() => {
      // oxlint-disable-next-line no-console
      console.error(errorString);
    }, 500);
  }

  return createRotatingPinoDest({
    logFile: join(logPath, 'main.log'),
  });
}

async function deleteAllLogs(logPath: string): Promise<void> {
  await rm(logPath, { recursive: true, force: true });
}

async function cleanupLogs(logPath: string) {
  const now = new Date();
  const earliestDate = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 3)
  );

  try {
    const remaining = await eliminateOutOfDateFiles(logPath, earliestDate);
    const files = filter(remaining, file => !file.start && file.end);

    if (!files.length) {
      return;
    }

    await eliminateOldEntries(files, earliestDate);
  } catch (error) {
    // oxlint-disable-next-line no-console
    console.error(
      'Error cleaning logs; deleting and starting over from scratch.',
      Errors.toLogFormat(error)
    );

    // delete and re-create the log directory
    await deleteAllLogs(logPath);
    mkdirSync(logPath, { recursive: true });
  }
}

// Exported for testing only.
export function isLineAfterDate(line: string, date: Readonly<Date>): boolean {
  if (!line) {
    return false;
  }

  try {
    const data = JSON.parse(line);
    return new Date(data.time).getTime() > date.getTime();
  } catch (e) {
    // oxlint-disable-next-line no-console
    console.log('error parsing log line', Errors.toLogFormat(e), line);
    return false;
  }
}

// Exported for testing only.
export function eliminateOutOfDateFiles(
  logPath: string,
  date: Readonly<Date>
): Promise<
  Array<{
    path: string;
    start: boolean;
    end: boolean;
  }>
> {
  const files = readdirSync(logPath);
  const paths = files.map(file => join(logPath, file));

  return Promise.all(
    map(paths, target =>
      // oxlint-disable-next-line promise/prefer-await-to-then, signal-desktop/no-then
      Promise.all([readFirstLine(target), readLastLines(target, 2)]).then(
        results => {
          const start = results[0];
          const end = results[1].split('\n');

          const file = {
            path: target,
            start: isLineAfterDate(start, date),
            end:
              // oxlint-disable-next-line typescript/no-non-null-assertion
              isLineAfterDate(end[end.length - 1]!, date) ||
              // oxlint-disable-next-line typescript/no-non-null-assertion
              isLineAfterDate(end[end.length - 2]!, date),
          };

          if (!file.start && !file.end) {
            unlinkSync(file.path);
          }

          return file;
        }
      )
    )
  );
}

// Exported for testing only.
export async function eliminateOldEntries(
  files: ReadonlyArray<{ path: string }>,
  date: Readonly<Date>
): Promise<void> {
  await Promise.all(
    map(files, file =>
      // oxlint-disable-next-line signal-desktop/no-then
      fetchLog(file.path).then(lines => {
        const recent = filter(lines, line => new Date(line.time) >= date);
        const text = map(recent, line => JSON.stringify(line)).join('\n');

        return writeFileSync(file.path, `${text}\n`);
      })
    )
  );
}

// Exported for testing only.
export async function fetchLog(logFile: string): Promise<Array<LogEntryType>> {
  const results = new CircularBuffer<LogEntryType>(MAX_LOG_LINES);

  const rawStream = createReadStream(logFile);
  const jsonStream = rawStream.pipe(
    split2(line => {
      try {
        return JSON.parse(line);
      } catch (e) {
        return undefined;
      }
    })
  );

  // Propagate fs errors down to the json stream so that for loop below handles
  // them.
  rawStream.on('error', error => jsonStream.emit('error', error));

  for await (const line of jsonStream) {
    const result = line && pick(line, ['level', 'time', 'msg']);
    if (!isLogEntry(result)) {
      continue;
    }

    results.push(result);
  }

  return results.toArray();
}

// Exported for testing only.
export function fetchLogs(logPath: string): Promise<Array<LogEntryType>> {
  let files: Array<string>;
  try {
    files = readdirSync(logPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return Promise.resolve([]);
    }
    throw error;
  }
  const paths = files.map(file => join(logPath, file));

  // creating a manual log entry for the final log result
  const fileListEntry: LogEntryType = {
    level: LogLevel.Info,
    time: new Date().toISOString(),
    msg: `Loaded this list of log files from logPath: ${files.join(', ')}`,
  };

  // oxlint-disable-next-line signal-desktop/no-then
  return Promise.all(paths.map(fetchLog)).then(results => {
    const data = flatten(results);

    data.push(fileListEntry);

    return sortBy(data, logEntry => logEntry.time);
  });
}

type AdditionalLogData = Omit<FetchLogIpcData, 'logEntries'>;

const EMPTY_ADDITIONAL_LOG_DATA: AdditionalLogData = {
  backupTierLogCode: 'unknown',
  capabilities: {},
  remoteConfig: {},
  statistics: {},
  user: {},
};

function fetchAdditionalLogData(
  mainWindow: BrowserWindow | undefined
): Promise<AdditionalLogData> {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return Promise.resolve(EMPTY_ADDITIONAL_LOG_DATA);
  }
  const contents = mainWindow.webContents;
  const frame = contents.mainFrame;
  const requestId = randomUUID();

  return new Promise(resolve => {
    function finish(data: AdditionalLogData): void {
      clearTimeout(timer);
      ipc.removeListener('additional-log-data-response', onResponse);
      resolve(data);
    }

    function onResponse(
      event: IpcMainEvent,
      responseId: unknown,
      data: AdditionalLogData
    ): void {
      if (
        event.sender === contents &&
        event.senderFrame === frame &&
        responseId === requestId
      ) {
        finish(data);
      }
    }

    // The main renderer may not be ready during first-run or crash recovery.
    const timer = setTimeout(
      () => finish(EMPTY_ADDITIONAL_LOG_DATA),
      3 * SECOND
    );
    ipc.on('additional-log-data-response', onResponse);
    try {
      contents.send('additional-log-data-request', requestId);
    } catch {
      finish(EMPTY_ADDITIONAL_LOG_DATA);
    }
  });
}

export async function fetchLogExportData(
  mainWindow: BrowserWindow | undefined
): Promise<FetchLogIpcData> {
  const [logEntries, additionalData] = await Promise.all([
    fetchLogs(join(app.getPath('userData'), 'logs')),
    fetchAdditionalLogData(mainWindow),
  ]);
  return { ...additionalData, logEntries };
}
