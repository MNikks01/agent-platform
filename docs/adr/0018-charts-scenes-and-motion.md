# 18. Own charts, two scenes and Motion in the web app

Status: proposed, 30 December 2026.

**Context.** The owner asked for a premium look in dark and light, with Motion, Three.js and charts on the
dashboards. The pages run under a strict content policy: no inline styles in the HTML from the server, no foreign
scripts. The browser tests fail on any error in the console, on an accessibility finding and on sideways scrolling.

**Decision.**

- **Charts are our own HTML and SVG** (`components/charts`). They are a few simple forms. They use the colours of the
  theme, so switching it redraws nothing, and every one has its numbers beside it or in a table.
- **Three.js draws two scenes** (`components/scenes`): the newest runs on the overview, from the same data as the list
  of runs, and the tapes on the sign-in pages, which are decoration and show no data. Each loads on its own after the
  page and draws only while something moves. Without WebGL the page is complete without it.
- **Motion** animates transforms only, with the features loaded separately. Text never fades, so its contrast holds
  at every moment. Reduced motion is respected everywhere, also in the scenes.
- **Colours are tokens** in `globals.css`, set once for each theme. Status is always a sign and a word as well.

**Alternatives.** A chart library brings its own styles and colours, sets inline styles that the policy refuses on the
server, and costs more than these few forms do. React Three Fiber adds a second renderer for two scenes. CSS alone
could do most of the motion, but not a marker that travels between sections.

**Consequences.** Three.js adds about 138 kB (compressed) to the pages with a scene, after everything else. A new kind
of chart has to be written here. If a screen needs zooming, brushing or thousands of points, a library is the
better choice, and this decision should be looked at again.
