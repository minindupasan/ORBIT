# Contributing to ORBIT

Thanks for helping. Bug reports, fixes, new sensor-library ports and documentation improvements are all welcome.

## Before you start

- Open an issue for anything larger than a small fix, so we can agree on the approach first.
- Hardware changes: use KiCad 10, run DRC, and keep the JLCPCB design rules in `pcb/ORBIT.kicad_dru` passing.
- Software changes: for Studio run `pnpm --dir studio test` and `pnpm --dir studio build` before opening a PR.

## Licensing of contributions

By submitting a contribution you agree that it is licensed under the license of the part of the repository
you changed, as listed in [`LICENSING.md`](LICENSING.md) (CERN-OHL-W-2.0 for `pcb/`, Apache-2.0 for software,
CC-BY-4.0 for documentation), and that you have the right to submit it. Sign off your commits
(`git commit -s`) to confirm the [Developer Certificate of Origin](https://developercertificate.org/).

Do not contribute material you do not have the right to share, for example manufacturer datasheets or
vendor-only library files.
