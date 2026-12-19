# HmiCraft Player for the desktop app

`node native/tools/player-exe.mjs` builds the Windows program (`native/player`) and copies it here
with the licenses of what it contains, and gathers `kit/`: the engine in source and the template
app that every integration kit carries (`native/tools/kit-source.mjs`). The app bundles this
folder; _Play native_ and _Deploy_ use them from it. Everything here except this file is made by
the tools and is not in git.
