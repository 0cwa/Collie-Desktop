# Copyright 2026 Collie Desktop contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Synthetic fixture runner only. Never pass a private message to this script."""
import argparse
import contextlib
import ctypes
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import resource
import shutil
import stat
import struct
import subprocess

ROLES = (
    ('model.esen.intgemm.alphas.bin', 'model', 31561787,
     '4aed7734152ae0045d1a69ae49c86cfda18f53c61f90e95e1d1de1c7c7c3b033'),
    ('vocab.esen.spm', 'vocabulary', 816054,
     '5ae254fa9b15aa182e70fd2a6186b1333c63a29a48043a9224c6aa4fcac058ad'),
    ('lex.50.50.esen.s2t.bin', 'shortlist', 4636248,
     'e2610211d3b9577d012638fe7e7e74ed7b4b708ce96b9e792e67c282a6492daa'),
)
CLONE_NEWUSER = 0x10000000
SCMP_CMP_MASKED_EQ = 7


class SeccompArgument(ctypes.Structure):
    _fields_ = [
        ('argument', ctypes.c_uint),
        ('operation', ctypes.c_int),
        ('mask', ctypes.c_uint64),
        ('value', ctypes.c_uint64),
    ]


@contextlib.contextmanager
def model_snapshot(path, size, expected):
    original = os.open(path, os.O_RDONLY | os.O_CLOEXEC | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(original, 'rb') as source, os.fdopen(
        os.memfd_create('verified-translation-model', os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING), 'wb+'
    ) as snapshot:
        metadata = os.fstat(source.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_size != size:
            raise ValueError(f'wrong input size for {path.name}')
        digest = hashlib.sha256()
        remaining = size
        while remaining:
            block = source.read(min(remaining, 1024 * 1024))
            if not block:
                raise ValueError(f'truncated input for {path.name}')
            snapshot.write(block)
            digest.update(block)
            remaining -= len(block)
        if source.read(1) or digest.hexdigest() != expected:
            raise ValueError(f'wrong digest for {path.name}')
        snapshot.flush()
        fcntl.fcntl(snapshot, fcntl.F_ADD_SEALS,
                    fcntl.F_SEAL_SEAL | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_WRITE)
        snapshot.seek(0)
        yield snapshot.fileno()


@contextlib.contextmanager
def worker_filter():
    lib = ctypes.CDLL('libseccomp.so.2')
    lib.seccomp_init.argtypes = [ctypes.c_uint32]
    lib.seccomp_init.restype = ctypes.c_void_p
    lib.seccomp_release.argtypes = [ctypes.c_void_p]
    lib.seccomp_syscall_resolve_name.argtypes = [ctypes.c_char_p]
    lib.seccomp_rule_add.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint]
    lib.seccomp_rule_add_array.argtypes = [
        ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int, ctypes.c_uint,
        ctypes.POINTER(SeccompArgument),
    ]
    lib.seccomp_export_bpf.argtypes = [ctypes.c_void_p, ctypes.c_int]
    context = lib.seccomp_init(0x7fff0000)
    if not context:
        raise RuntimeError('seccomp init failed')
    try:
        denied = (
            (b'socket', errno.EPERM), (b'socketpair', errno.EPERM), (b'connect', errno.EPERM),
            (b'io_uring_setup', errno.EPERM), (b'io_uring_enter', errno.EPERM),
            (b'io_uring_register', errno.EPERM), (b'unshare', errno.EPERM), (b'setns', errno.EPERM),
            # clone3 uses a pointer for flags; ENOSYS permits normal threads via clone.
            (b'clone3', errno.ENOSYS),
        )
        for name, error in denied:
            number = lib.seccomp_syscall_resolve_name(name)
            if number < 0 or lib.seccomp_rule_add(context, 0x00050000 | error, number, 0):
                raise RuntimeError('seccomp rule failed')
        clone = lib.seccomp_syscall_resolve_name(b'clone')
        condition = SeccompArgument(0, SCMP_CMP_MASKED_EQ, CLONE_NEWUSER, CLONE_NEWUSER)
        if clone < 0 or lib.seccomp_rule_add_array(
            context, 0x00050000 | errno.EPERM, clone, 1, ctypes.byref(condition)
        ):
            raise RuntimeError('seccomp clone rule failed')
        with os.fdopen(os.memfd_create('translation-seccomp', os.MFD_CLOEXEC), 'wb+') as bpf:
            if lib.seccomp_export_bpf(context, bpf.fileno()):
                raise RuntimeError('seccomp export failed')
            bpf.seek(0)
            yield bpf.fileno()
    finally:
        lib.seccomp_release(context)


def run_executable(executable, libraries, assets, content):
    with contextlib.ExitStack() as stack:
        filter_fd = stack.enter_context(worker_filter())
        fds = [filter_fd]
        command = [
            '/usr/bin/bwrap', '--unshare-all', '--unshare-user',
            '--die-with-parent', '--new-session', '--clearenv',
            '--setenv', 'LC_ALL', 'C', '--setenv', 'LD_LIBRARY_PATH', '/lib64',
            '--seccomp', str(filter_fd),
            '--ro-bind', str(executable.resolve(strict=True)), '/translation-worker',
        ]
        for path in libraries:
            command += ['--ro-bind', str(path.resolve(strict=True)), '/lib64/' + path.name]
        for source, role, size, digest in ROLES:
            fd = stack.enter_context(model_snapshot(assets / source, size, digest))
            fds.append(fd)
            command += ['--ro-bind-data', str(fd), '/models/' + role]
        command += ['--remount-ro', '/', '--', '/translation-worker']
        result = subprocess.run(
            command, input=content, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            close_fds=True, check=False,
            pass_fds=fds, timeout=15, env={},
        )
        return result


def frame(payload):
    return struct.pack('>I', len(payload)) + payload


def require(condition, failure):
    if not condition:
        raise RuntimeError(failure)


def stage_resources(destination, worker, notices):
    # Create a new staging directory. Publish approval last so an incomplete
    # bundle cannot satisfy Desktop's readiness check.
    destination.mkdir()
    installed_worker = destination / 'translation-worker'
    shutil.copyfile(worker, installed_worker)
    installed_worker.chmod(0o755)
    shutil.copyfile(notices, destination / 'THIRD-PARTY-NOTICES.txt')
    filter_path = destination / 'worker.bpf'
    with worker_filter() as file, filter_path.open('xb') as output:
        with os.fdopen(os.dup(file), 'rb') as source:
            shutil.copyfileobj(source, output)
    worker_digest = hashlib.sha256(installed_worker.read_bytes()).hexdigest()
    filter_digest = hashlib.sha256(filter_path.read_bytes()).hexdigest()
    (destination / 'approval.json').write_text(
        json.dumps({'workerSha256': worker_digest, 'filterSha256': filter_digest}) + '\n',
        encoding='utf-8',
    )
    print('Staged verified worker and filter with release notices')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assets', type=Path, required=True)
    parser.add_argument('--worker', type=Path, required=True)
    parser.add_argument('--isolation-probe', type=Path, required=True)
    parser.add_argument('--library', type=Path, action='append', required=True)
    parser.add_argument('--stage-resources', type=Path)
    parser.add_argument('--package-json', type=Path)
    parser.add_argument('--notices', type=Path)
    options = parser.parse_args()
    files = [options.worker, options.isolation_probe, *options.library]
    if not all(path.is_file() for path in files):
        parser.error('Worker, probe and library paths must refer to regular files')
    if len({path.name for path in options.library}) != len(options.library):
        parser.error('Library basenames must be unique')
    if options.stage_resources:
        if not options.package_json or not options.notices or not options.notices.is_file():
            parser.error('Staging requires package.json and the audited native notices')
        if options.notices.stat().st_size == 0:
            parser.error('Native notices must not be empty')
        subprocess.run([
            'python3', str(Path(__file__).with_name('check_linux_abi.py')),
            str(options.package_json), str(options.worker), str(options.isolation_probe),
        ], check=True)
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))

    def run(executable, payload):
        return run_executable(executable, options.library, options.assets, payload)

    result = run(options.worker, frame('Buenos días.'.encode()))
    require(result.returncode == 0 and result.stdout == frame(b'Good morning.'),
            'Confined synthetic translation failed')
    print('Confined synthetic Spanish to English translation passed')

    # Check that every rejected frame produces neither a result nor a process error dump.
    bad_frames = {
        'empty': frame(b''),
        'oversized': struct.pack('>I', 4097),
        'truncated': struct.pack('>I', 2) + b'a',
        'trailing bytes': frame(b'a') + b'b',
        'malformed UTF-8': frame(b'\xff'),
        'embedded NUL': frame(b'a\x00b'),
        'blank text': frame(b' '),
    }
    for label, payload in bad_frames.items():
        bad = run(options.worker, payload)
        require(bad.returncode != 0 and not bad.stdout, f'Invalid frame accepted: {label}')
        print(f'Invalid frame rejected: {label}')

    first_model = ROLES[0]
    try:
        with model_snapshot(options.assets / first_model[0], first_model[2], '0' * 64):
            raise RuntimeError('Wrong model digest accepted')
    except ValueError:
        print('Wrong model digest rejected')

    # Deliberately open an inheritable descriptor in the launcher.
    other = os.open('/dev/null', os.O_RDONLY)
    try:
        inherited = fcntl.fcntl(other, fcntl.F_DUPFD, 200)
    finally:
        os.close(other)
    try:
        require(inherited == 200 and os.get_inheritable(inherited),
                'Could not establish inherited file descriptor control')
        isolation = run(options.isolation_probe, b'')
    finally:
        os.close(inherited)
    require(isolation.returncode == 0, 'Worker isolation control failed')
    print('Socket, nested namespace, filesystem, readonly model and file descriptor controls passed')
    if options.stage_resources:
        stage_resources(options.stage_resources, options.worker, options.notices)


if __name__ == '__main__':
    main()
