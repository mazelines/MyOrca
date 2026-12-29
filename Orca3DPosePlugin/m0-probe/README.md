# M0 local diagnostic (Windows)
Temporary trusted-worker probe, not a production plugin. Inspect before approving.
Panel runs WebGL checks in memory and writes a dummy IndexedDB record on first open.
Reload and reopen once to verify and remove the record. No real assets.
Worker launches the local Orca CLI with fixed agent list --json arguments only.
It returns booleans only. The test file uses synthetic data and temporary files.
Unload with orca plugin dev unload m0-probe --json from the repository root.
