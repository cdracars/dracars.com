---
title: "Skillhound: sniffing out the right agent skill"
slug: skillhound
description: "A build log for a small offline CLI that finds local agent skills, reads the line that matters, and shows exactly which file it came from."
publishedAt: 2026-12-10
updatedAt: 2026-12-10
draft: false
indexImage: /images/build-logs/skillhound/skillhound-cover.jpg
heroImageAlt: "A floppy-eared hound follows a dotted trail of files to a folder marked with a check."
author: Dracars
category: tools-software
status: current
projectState: testing
statusNote: Built and checked; source and public distribution are still being prepared
tags: [agents, skills, cli, node, typescript]
testedWith:
  - Synthetic example skill catalogs
  - Automated checks on Windows and Linux
affiliateLinksPresent: false
---

:::tldr The build in brief
- Agent skills are folders with a `SKILL.md` file, and the same skill can show up in several places through links and copies.
- Skillhound is a small offline command-line tool that finds a skill, finds the line inside it, and shows the full file with its real path and a byte hash.
- Two packaging mistakes surfaced along the way: TypeScript that ran from source but not once installed, and an "offline" install check that only passed because of a warm local cache.
- Source and public distribution are still being prepared, so there is nothing to download yet.
:::

!photo skillhound-cover.jpg | Editorial illustration of Skillhound finding the source file. | A floppy-eared hound follows a dotted trail of files to a folder marked with a check.

## A pile of skill folders

Coding agents increasingly read *skills*: a folder holding a `SKILL.md` file with a short name, a description, and instructions. Once there are more than a handful, they live in several places. Some are linked into another folder rather than copied. Sometimes two different folders hold a skill with the same name.

That makes a simple question harder than it should be: which file is this skill, actually? The listing an agent shows tells you a name. It does not always tell you which bytes are behind that name.

Skillhound is a small answer to that question. It is a lookup tool, not an agent, not a skill installer, and not a replacement for whatever an agent host uses to load skills.

## Three commands

Skillhound has three commands, and each one reads only the folders you point it at:

- `find` matches every query word against a skill's name and description.
- `lookup` matches every query word within a single line of a `SKILL.md`, and reports the line number.
- `show` prints one skill's full file, its real path, and a SHA-256 hash of its exact bytes.

With a synthetic `./my-skills` catalog holding one `packing-list` skill:

```
$ skillhound find packing --root ./my-skills
packing-list - Plan what to pack for a trip.
  ./my-skills/packing-list/SKILL.md

$ skillhound lookup weather --root ./my-skills
./my-skills/packing-list/SKILL.md:6: Check the weather before choosing clothes.

$ skillhound show packing-list --root ./my-skills
packing-list
Source: ./my-skills/packing-list/SKILL.md
SHA-256 (file bytes): <64 hex characters>

---
name: packing-list
description: Plan what to pack for a trip.
---
# Packing list
Check the weather before choosing clothes.
```

Paths are shortened here; the tool prints full paths. `--json` returns the same information as structured output. A search with no result exits with code 1, and a bad catalog, bad input, or ambiguous name exits with code 2.

With no `--root`, it looks only in the current directory's `.agents/skills`. It does not guess at other locations or scan the whole disk.

## One skill, several doorways

The decision that shaped the tool was how to treat a skill seen through more than one entry.

If `./team/trip-packing` is a link to `./my-skills/packing-list`, searching both folders finds one skill, not two. Skillhound resolves each entry to its real file and lists the other entries as aliases. The hash describes that one real file.

If two *different* files share a name, Skillhound does not pick one quietly. A second, unrelated `packing-list` in `./shared-skills` shows up in search results marked as ambiguous, and `show` refuses:

```
$ skillhound show packing-list --root ./my-skills --root ./shared-skills
Skillhound: Ambiguous skill name "packing-list": 2 canonical files match:
  ./my-skills/packing-list/SKILL.md
  ./shared-skills/packing-list/SKILL.md
```

The fix is to narrow the roots. That is a little less convenient than a best guess, but a wrong guess here means reading the wrong instructions without knowing it.

Catalog problems are reported, not skipped. Missing folders, broken links, malformed frontmatter, invalid UTF-8, and `SKILL.md` files over 128 KiB fail with a diagnostic rather than producing a quietly incomplete list.

## It worked from source, not once installed

Skillhound is written in TypeScript. Recent Node versions can run TypeScript files directly by stripping the types, so running from the source folder worked from the start.

Installing the packed package was a different story. Node refuses to strip types from files under `node_modules`, so the installed command failed with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. Passing source checks had not proved that installation worked.

The package now compiles to plain JavaScript before it is packed. A separate check builds the package, installs it into a fresh temporary folder, and runs the installed command against the example catalog.

## The offline check that wasn't

That install check is meant to run offline. It passed locally, then failed on a clean CI runner with `ENOTCACHED`.

The installation had been relying on registry metadata already sitting in the local npm cache. A clean machine only had the dependency tarballs, not the metadata a fresh offline install needs.

The correction was to prepare an isolated cache explicitly during setup: fetch the declared dependency into a new, empty cache folder, then run the install with `--offline` against only that cache. Setup may use the registry; Skillhound itself never makes a network call. The failed run was kept as part of the record rather than rerun until it went green.

## What the checks cover

As of December 10, 2026:

- Strict TypeScript checks, catalog tests on synthetic fixtures, and tests that run the actual command and check its exit codes, output and error text.
- Locally on Windows, 28 tests passed and one test was skipped. That skipped test checks a file-permission error that only behaves predictably on Linux, where it runs in CI.
- The latest automated run passed on both Windows and Linux, including the packaged-install check.

Those checks have limits. macOS has not been tested. A matching hash proves which file Skillhound selected; it does not prove that any agent host discovered, loaded or followed that skill. Skillhound reads only `SKILL.md` files in the immediate skill folders, so it does not search a skill's other documents. Skill contents can carry instructions from whoever wrote them, so point it only at folders you trust.

AI coding agents did much of the implementation work, and their output was checked with the same tests as everything else.

## Where it stands

Skillhound is built and passing its checks, but it is not publicly available yet. Source and public distribution are still being prepared, so there is no download link here. This log will get a dated update when that changes.
