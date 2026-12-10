---
id: SF-12
title: Machine places from install and the configuration
step: analyst
status: todo
mode: subagents
auto: true
branch: SF-8
repo: spec-flow-SF-8
vault: Tickets/SF-12-machine-places-from-install-and-the-configuration
created: 2026-12-10
updated: 2026-12-10
tags: [spec/SF-12, step/analyst, branch/SF-8, status/todo]
---
<!-- spec-card -->
<!-- markdownlint-disable-file MD013 MD025 -->

# SF-12 — Machine places from install and the configuration

## Summary

spec-run guesses folders of other programs from macOS paths, such as the iCloud vault, so it fails on WSL and Linux. The install also leaves the actors' Claude Code plugins to the owner. SF-12 makes the install detect each place and write it into the configuration, gathers the tool's own places in one module with the XDG variables, and lets the tool carry the actors' plugins and skills.

## Plan

## Log

- 2026-12-10 12:15 — spec opened on `SF-8`
