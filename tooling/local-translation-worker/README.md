# Linux offline translation worker proof

This development tool runs Spanish-to-English inference in a disposable Linux x64
worker with synthetic input. Collie-Desktop does not expose a translation
feature or pass it message content. This tool neither downloads nor redistributes
a model, a worker binary, or a library. A production integration needs
approved and immutable runtime artifacts, source and license notices, and its
own installed-app acceptance tests.

## Build from verified source

Use Rust 1.88 or later, CMake, and a C++ compiler. Prepare Slimt with
[Collieglot's native source materializer][prepare] at
`0a3dcc6a68d9bc018ba93d63bf95cbcd6cd700d4`. Its manifest pins the wrapper,
both patches, and the nested source trees. Reuse an existing prepared tree if
available. Plan for the native build and keep it outside either checkout.

Set `collieglot_repo` to the Collieglot repository containing that revision,
`slimt_source` to the prepared Slimt directory, and `worker_build` to a new
absolute scratch directory. From this checkout, run:

```sh
tool_dir="$PWD/tooling/local-translation-worker"
python3 "$tool_dir/verify_slimt.py" "$collieglot_repo" "$slimt_source"
mkdir "$worker_build"
cp "$tool_dir/Cargo.toml" "$tool_dir/Cargo.lock" "$worker_build/"
cp -R "$tool_dir/src" "$worker_build/src"
ln -s "$slimt_source" "$worker_build/slimt"
cargo build --locked --offline --manifest-path "$worker_build/Cargo.toml"
```

The cache must contain the registry crates in the lockfile. Use the same C++
standard library for the build and smoke test. On the Secureblue Linux proof
host, the prepared Slimt sources use clang++ with
`CXXFLAGS='-stdlib=libc++ -include functional'`, and the Rust link uses both the
system C++ compatibility library and LLVM's libc++ libraries.

## Run the synthetic proof

Use bubblewrap with user namespaces and libseccomp available. Set
`spanish_assets` to a directory with the three *installed*, decompressed
Spanish-to-English files named in `probe.py`. Their sizes and SHA-256 digests
match the [Collieglot approved model policy][policy]. Supply one `--library`
argument for every dynamic loader dependency of the just-built worker and
isolation probe. Use the soname expected by the loader as the file basename.
For example, on an x64 system with standard glibc paths:

```sh
python3 "$tool_dir/probe.py" \
  --assets "$spanish_assets" \
  --worker "$worker_build/target/debug/translation-worker" \
  --isolation-probe "$worker_build/target/debug/isolation-smoke" \
  --library /lib64/ld-linux-x86-64.so.2 \
  --library /lib64/libc.so.6 \
  --library /lib64/libgcc_s.so.1 \
  --library /lib64/libm.so.6 \
  --library /lib64/libstdc++.so.6
```

Add the matching libc++, libc++abi and LLVM unwind files when using that
toolchain. The supplied binaries and library paths are trusted development
inputs. The harness verifies all model bytes into sealed memory before
mounting read-only copies. The worker's filesystem exposes only those files,
its executable and the listed libraries. The filter denies socket creation and
nested user namespaces, including on Jammy's bubblewrap. The test also checks
absence of host files, model writability and unrelated inherited descriptors.

The one-request process reads a four-byte big-endian size followed by 1 to
4,096 bytes of valid, nonblank UTF-8 with no NUL bytes. End of input is required. On success it
sends the same framing around at most 16,384 bytes of UTF-8 and exits zero.
On failure it exits nonzero and the harness suppresses stderr. Only synthetic
data crosses the pipes. The harness times out and terminates the worker after
15 seconds.

## Check Linux compatibility

The Linux translation compatibility job builds the same verified worker on
Ubuntu 22.04. It checks the imported glibc versions of both binaries and
libstdc++ against Desktop's existing DEB minimum. The synthetic test uses the
pinned Spanish fixture and the runner's system glibc and libgcc. Those system
libraries are not bundled. No binary or model is uploaded.

[prepare]: https://github.com/0cwa/Collieglot/blob/0a3dcc6a68d9bc018ba93d63bf95cbcd6cd700d4/tooling/native/prepare.py
[policy]: https://github.com/0cwa/Collieglot/blob/0a3dcc6a68d9bc018ba93d63bf95cbcd6cd700d4/app/src/hardened/assets/model-policy.json
