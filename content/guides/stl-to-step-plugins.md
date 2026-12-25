---
title: "Convert STL to STEP inside FreeCAD or Fusion 360"
slug: stl-to-step-plugins
description: "How to install and use the STL to STEP plugins for FreeCAD and Autodesk Fusion 360, and what the converted geometry does not include."
publishedAt: 2026-12-25
updatedAt: 2026-12-25
author: Dracars
category: tools-software
tags: [cad, stl, step, freecad, fusion-360, plugins]
testedWith:
  - STL to STEP for FreeCAD
  - STL to STEP for Fusion 360
affiliateLinksPresent: false
draft: true
---

:::tldr The short version
- Two plugins bring the open-source [stl2step](https://github.com/BlinkingSun/stl2step) engine into FreeCAD and Autodesk Fusion 360.
- Pick the STL units, then choose **TrueForm** to recover planes, cylinders and fillets where possible, or **Verbatim** to keep the faceted surfaces.
- The result is direct B-Rep geometry. It does not bring back sketches, constraints, dimensions or feature history.
:::

## Before you start

The plugins put STL-to-STEP conversion in the CAD tool where the editable geometry will be used next. They do not make mesh conversion perfect. The [build log](/build-logs/stl-to-step-plugins/) covers how they came about.

- **FreeCAD:** FreeCAD 1.0 or newer. Prebuilt engines are currently published only for Windows x64. On other platforms, you need to build `stl2step` yourself.
- **Fusion 360:** Autodesk Fusion 360 for Windows x64, with permission to install add-ins. The add-in does not currently package or support macOS.

As read from GitHub on December 25, 2026, the latest releases were [v0.6.1 for FreeCAD](https://github.com/cdracars/stl2step-freecad/releases) (dated October 17, 2026) and [v0.3.0-prototype for Fusion 360](https://github.com/cdracars/stl2step-fusion/releases) (dated September 13, 2026).

## Install the FreeCAD workbench

These steps use the Windows release ZIP, which includes the engine and works offline.

1. Download the latest `stl2step-freecad-<version>.zip` from the [FreeCAD releases page](https://github.com/cdracars/stl2step-freecad/releases).
2. Extract it so the `stl2step-freecad` folder lands directly in FreeCAD's user `Mod` directory, for example `%APPDATA%\FreeCAD\v1-1\Mod\stl2step-freecad`. Use the directory that matches your FreeCAD version.
3. Keep the whole folder intact. Copying only the Python files is not enough.
4. Restart FreeCAD and select **STL to STEP** in the workbench selector.

You can also clone the repository into the `Mod` directory with git. A clone does not include the engine, so the add-on offers to download it the first time you run the tool. It asks first and shows the URL, size and install location.

If you are upgrading from 0.5.x or earlier, delete the old `Mod\Stl2StepFreeCAD` folder before installing.

## Convert a mesh in FreeCAD

Switching to the **STL to STEP** workbench opens the conversion panel. **STL to STEP Solid** on the toolbar or menu reopens it.

1. To convert an imported mesh, select exactly one mesh object and run **STL to STEP Solid**. To convert a file, run the command with no mesh selected and choose an `.stl` file.
2. Choose the input units: **Millimetres** or **Inches**.
3. Choose **TrueForm** or **Verbatim**.
4. Click **OK** and let the conversion finish.

On success, the STEP is inserted into the document you started from and the view is fitted. The source mesh is hidden only after the STEP imports successfully.

## Install the Fusion 360 add-in

1. Download the Windows release ZIP from the [Fusion 360 releases page](https://github.com/cdracars/stl2step-fusion/releases). **Code → Download ZIP** does not include the conversion engine.
2. Extract it and open the extracted folder. Find the inner `Stl2StepFusion` folder, the one that contains `Stl2StepFusion.manifest`.
3. Copy that complete folder to `%APPDATA%\Autodesk\Autodesk Fusion 360\API\AddIns`.
4. Start or restart Fusion 360.
5. Open **Utilities → Scripts and Add-Ins**, select the **Add-Ins** tab, select **Stl2StepFusion**, click **Run** and check **Run on Startup**.
6. Close the window. The **STL to STEP Solid** command is in the **Utilities** workspace.

The release archive includes the converter and the runtime DLLs it needs, so there is no separate Python, OpenCASCADE or PATH setup.

## Convert a mesh in Fusion 360

A Fusion **Design** document must be open when you start the command.

1. Click **STL to STEP Solid**.
2. Choose the STL units: millimetres or inches.
3. Choose **TrueForm** (the recommended mode) or **Verbatim**.
4. Click **OK**, then choose an `.stl` file.
5. Wait for the conversion to finish. The STEP opens as a new Fusion document, and the document you had open is not modified.

Large meshes can take several minutes. There is no progress percentage. **Cancel** stops the converter and cleans up its temporary files.

## Choose units and mode

STL files do not reliably record their units, so check this choice. The wrong units change the size of the imported model.

- **TrueForm** recovers planes, cylinders and fillets where the mesh supports them.
- **Verbatim** preserves the original faceted surfaces. The Fusion add-in's notes say it is usually faster.

## What you get back

The output is direct B-Rep geometry. It does not recreate sketches, constraints, dimensions, parametric feature history or a Fusion timeline.

For Fusion 360, the documented limitations also say that open, self-intersecting or very large meshes may produce open shells, take a long time or fail to import.

## If something goes wrong

- **The FreeCAD workbench is missing:** confirm the folder is directly inside `Mod`, then restart FreeCAD.
- **The FreeCAD engine will not start:** confirm `stl2step.exe` and all the DLLs are in the add-on's `freecad\stl2step\bin\windows-x86_64` folder, or set `STL2STEP_EXECUTABLE` to the engine's path.
- **FreeCAD conversion or import fails:** the error dialog shows a temporary directory that has been kept, and the Python console reports the engine exit code, output path and error output.
- **FreeCAD reports a warning:** one component may have stayed faceted while others were reconstructed.
- **The Fusion add-in is not listed:** check that you copied the inner `Stl2StepFusion` folder, not the outer ZIP folder or the `.py` file alone.
- **The Fusion command is missing:** select the add-in under Scripts and Add-Ins, click **Run**, then restart Fusion with **Run on Startup** checked.
- **Windows reports a missing DLL in Fusion:** confirm the entire `bin\windows-x86_64` folder was copied.
- **The Fusion release shows only source archives:** the packaged add-in is missing. Report the missing Windows file instead of installing a source archive.

## Questions for Cody

- Have you converted a model with either plugin? If so, which models, modes and units, and what happened?
- Which FreeCAD, Fusion 360 and Windows versions have you actually used? `testedWith` currently repeats only the two plugin names from the build log.
- Is there a real before-and-after example or screenshot to include? The build log's image is an AI-generated illustration, not a conversion result.
- When would you pick Verbatim over TrueForm?
- The latest Fusion release is tagged `v0.3.0-prototype`, while the build log marks the project as in use. Should the guide call the Fusion add-in a prototype?
- Does the latest Fusion release include the Windows ZIP described in its install steps?
- Can the FreeCAD add-on be installed from the Addon Manager's catalog today? Its README mentions the Addon Manager, but its install steps cover only git and the release ZIP.
- Has the FreeCAD add-on been used on macOS or Linux with a self-built engine?
- Do the Fusion limitations for open, self-intersecting or very large meshes also apply to FreeCAD?
