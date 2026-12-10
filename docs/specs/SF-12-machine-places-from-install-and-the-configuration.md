---
id: SF-12
title: Machine places from install and the configuration
step: researcher
status: doing
mode: subagents
auto: true
branch: SF-8
repo: spec-flow-SF-8
vault: Tickets/SF-12-machine-places-from-install-and-the-configuration
created: 2026-12-10
updated: 2026-12-10
tags: [spec/SF-12, step/researcher, branch/SF-8, status/doing]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-12 — Machine places from install and the configuration

## Summary

spec-run guesses the folders of other programs from macOS, so it fails on WSL and Linux, and each actor needs plugins that the owner installs by hand.
With SF-12, `spec-run install` writes each place into the configuration, and the tool carries the actors' plugins and skills. The tool's own folders follow the XDG variables.

## Plan

## Log

- 2026-12-10 12:15 — spec opened on `SF-8`
- 2026-12-10 12:17 — brainstorming done: design in the analyst note
- 2026-12-10 12:26 — analyst done: D1-D5 kept, Q1-Q4 assumed auto, 7 critic findings settled
