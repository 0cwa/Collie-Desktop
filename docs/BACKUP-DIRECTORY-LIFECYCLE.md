<!-- Copyright 2026 Collie Desktop contributors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Directory ownership after changing backup folders

When a switch creates a marked destination, Collie stages each new snapshot, media directory and bucket in a randomly named sibling of `SignalBackups`. It creates the selection's zero-byte marker in that stage, verifies the stage identity and publishes the directory with an exclusive rename. An existing destination survives the rename. Concurrent attachment jobs can use the winning bucket after checking its ownership. An unmarked directory at a backup path fails that check.

If Collie stops before publication, one `.collie-stage-<UUID>` directory per interrupted creation can remain beside `SignalBackups`. A stage created by Collie is empty or contains the single zero-byte `.collie-<selection UUID>` marker. Collie writes backup data only after publication. A retry chooses a fresh name. Restore, pruning and Turn off operate inside the selected backup root and leave those siblings alone, including any contents someone subsequently placed there.

During removal, Collie first removes the validated data and retains the marker. It then exclusively renames the directory within its parent to `<marker>.remove-<device>-<inode>-<birthtime in nanoseconds>`. A retry can verify that identity before and after the marker is unlinked. It accepts only the expected marker or an empty directory and finishes with a nonrecursive directory removal. A mismatched identity or unexpected content stops cleanup. Turn off also checks retired directories within the media tree. Snapshot pruning checks retired directories at the root.

## Platform limits

- Publication needs write access to the selected parent and a same-filesystem exclusive rename into the destination. Linux uses `renameat2(RENAME_NOREPLACE)`, macOS uses `renamex_np(RENAME_EXCL)` and Windows uses `MoveFileExW` without replacement or cross-volume copying. An unsupported operation fails the backup.
- Retirement requires a usable filesystem identity and birth time. Moving or remounting a volume can change those values and stop automatic cleanup.
- Linux binds operations on an opened parent to its procfs descriptor. macOS and Windows check parent path identity around namespace operations. A process with write access to the same directories can forge visible markers or swap individual entries between filesystem calls. In particular, directory creation and the first identity read of a private stage are separate calls, as are the final identity check and directory removal.
- Recovery covers process termination. The protocol does not guarantee persistence ordering after power loss. Existing unmarked directories stranded by older builds have no ownership evidence and still require an explicit decision by the owner.

The filesystem regression tests exercise both sides of marker creation, exclusive publication against an existing empty directory, replacement of the stage, and restart after marker unlink. Linux verification also killed a process at each of the four marker transitions and restored two independently selected roots with an abandoned stage present. Windows, macOS and physical removable media were not exercised in that run.
