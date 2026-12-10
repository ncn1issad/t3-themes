# Catppuccin → T3 Themes Sync

This branch is the default branch of `ncn1issad/t3-themes`. It polls the Catppuccin T3 Code port (`catppuccin/t3-code`, falling back to `ncn1issad/t3-code` before org transfer) once a day and opens single-file update PRs against `SunkenInTime/t3-themes` whenever any of the three flagship Lavender themes change:

- `themes/catppuccin-mocha-lavender.json`
- `themes/catppuccin-macchiato-lavender.json`
- `themes/catppuccin-frappe-lavender.json`

Keeping this workflow on an orphan `sync` branch ensures upstream `SunkenInTime/t3-themes` workflows never run on this fork and PR branches stay cleanly based on `SunkenInTime/t3-themes:main`.

## Setup

Add a **classic Personal Access Token** with `public_repo` scope as repository secret `T3_THEMES_SYNC_TOKEN` on `ncn1issad/t3-themes` (classic is required because fine-grained PATs cannot open PRs on another user's public repository).
