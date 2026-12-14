# Gen NX Sketch

Version 3.36. What changed in each version, and who asked for it, is in [CHANGELOG.md](CHANGELOG.md) and on the start page under *What changed in each version*.

Web app that reads a MIDAS Gen NX model through the MIDAS API and draws sketch plans and elevations for drafters.

- **Start page:** enter the project name and MAPI-Key, then *Load model from Gen NX* or *Open project…* (the two main buttons), or *Demo*. *Change project or model* in the sidebar brings it back.
- **Input:** base URL (default `https://moa-engineers.midasit.com:443/gen`) and your MAPI-Key (Gen NX > Apps > API Settings). Gen NX must be open with the model loaded.
- **Reads:** `/db/NODE`, `/db/ELEM`, `/db/SECT`, `/db/THIK`, `/db/STOR`, `/db/MATL`, `/db/UNIT` (read only).
- **Writes, only on "Send edits to Gen NX":** `/db/REBB` and `/db/REBC`, the edited rebar types (two presses; save the Gen NX model first).
- **Grid:** the Gen NX API has no grid table, so grid lines are made from column positions (and wall ends), merged within a tolerance. Numbers 1,2,3 along X and letters A,B,C along Y (I and O skipped). You can switch to manual grid coordinates.
- **Views:** one plan per story (from Story Data, or from beam levels if there is none) and one elevation per grid line.
- **Display:** monochrome drafting style, or colour by section with a legend. Section name labels can be turned on or off.
- **Exports:** PDF (this view, one drawing type, or all views; A3 with title block and scale), DXF R12 (mm or m, layers, colours, linetypes and text styles of the office drawing standard STANDAR GAMBAR: SS00GG grid, SS00G3 beam edges, AS BALOK, SS00G5 columns, SS00H1/SS00H2 hatches, TEXT KOLOM/GIRDER/BEAM, DIM, REBAR; or one layer per section), and a standalone 3D HTML where hovering a member shows its section name.
- **3D section plane:** *Section plane* in the 3D toolbar cuts the model across X, Y or Z, as in SketchUp. Move it with the slider, the m box, Snap (1.2 m above a level, 0.5 m in front of a grid line) or by dragging its orange frame; Flip keeps the other side, Section fill shows the cut faces dark.
- **Project file:** *Save project* (Ctrl+S) keeps the model, the rebar edits and the project settings in one `<Project>_project.json`. See *Saving projects* below.

## Potongan 3D (sections from a 3D model)

`/potongan3d/` opens a 3D structure DXF from AutoCAD (3D solids; save as DXF 2013 or newer), shows it in 3D, lets you draw cut lines (parallel to X, parallel to Y, or two clicks on the plan) with a view depth, and downloads the sections as one DXF in the office format: leaders with a dot and MTEXT (DIM 100), layers TEXT GIRDER / TEXT BEAM / TEXT KOLOM / TEXT PILECAP, slabs labelled with TRIANGLE ELEV, level marks (LANTAI n, SFL), grid bubbles and dimensions.

- **IDs** are made from type and size (G23 = girder 200x300, B = secondary beam, FG/FB = ground beams, K = column, S12/FS12 = slab 120, W20 = wall 200, pile caps keep their block name). They can be renamed per size in *Daftar ID*.
- **Levels** come from slab tops and can be renamed in *Level*.
- Offline single file: `node public/potongan3d/build-single.mjs Potongan3D.html`.

## Rebar detail

- Reads Gen NX *Modify Beam Rebar Data* (`/db/REBB`), *Modify Column Rebar Data* (`/db/REBC`) and *Rebar Input for Checking* (`/db/RCHK`), drawn as schedule tables.
- A section with several rebar arrangements gets one type each, named `B2A3-A`, `B2A3-B`, ... Plans and elevations label those members by type.
- **Double-click** a member in a plan or elevation to open its rebar type (framed in red). Clicking a member in 3D does the same.
- **Edit rebar** (sidebar, Rebar detail tab): pick a type, or double-click a member or a table, change the bars and press Apply. Sections with no rebar in the model can be given some. **Use MIDAS rebar** puts the Gen NX data back for that type (or for all types). Edits are saved in the project file (`REBAR_USER`).

## Saving projects

- **Save project / Ctrl+S:** downloads `<Project>_project.json` (the browser's downloads, Ctrl+J). Each save is a new download; keep the latest in the project folder.
- **The file** is the Model JSON with two extra keys: `GNX_PROJECT` (id, name, saved at, revisions) and `GNX_SETTINGS` (project name, grid, display, text size, slab, DXF units). Gen NX tables and `REBAR_USER` stay at the top level, so older versions still open it. The MAPI-Key is never in the file.
- **Open JSON file** (start page, From a JSON file, or drop the file on the page) takes a project file, an old Model JSON or a Gen NX database export.
- **Recent projects** on the start page (last 10, in this browser) reopen the file, or the browser copy if the file cannot be read. Unsaved work is autosaved in the browser and offered back with **Restore**.
- **Update model from Gen NX** (sidebar) reads a revised model for the open project, shows what changed, can save the current version first as `_R0.json`, keeps the settings and rebar edits, and lists what needs checking.

## Login (password)

Set the environment variable `APP_PASSWORD` and the site asks for that password before the app and the MIDAS proxy. Without it the site is open.

- Netlify: *Site configuration > Environment variables > Add a variable*: key `APP_PASSWORD`, value the team password. Redeploy (Deploys > Trigger deploy) after adding or changing it.
- Optional `APP_SECRET` (any long random text): changing it, or the password, logs everyone out.
- Local server: `APP_PASSWORD=yourpassword node server.mjs` (Windows cmd: `set APP_PASSWORD=yourpassword` then `node server.mjs`).
- The login lasts 30 days on each device; *Log out* is at the top right.

## Output Sketch

The **Output Sketch** button saves one ZIP with every drawing:
`<Project>_Sketch/PDF/` (one PDF per drawing type), `DXF/` (one DXF per drawing type) and `HTML/` (the 2D, rebar and 3D views in one file).

## Run on your computer (quickest)

Needs Node.js 18 or newer. No `npm install` needed.

```bash
node server.mjs
```

Open http://localhost:8080. The local server also contains the API proxy.

## Deploy to Netlify

The browser cannot call the MIDAS API directly because of CORS, so the app calls its own small proxy (`netlify/functions/midas.mjs`); the password gate is an edge function (`netlify/edge-functions/auth.js`, shared code in `auth.mjs`). `netlify.toml` already points Netlify at `public/` and both folders, with no build step. Drag-and-drop deploy at app.netlify.com/drop does **not** run functions, so use the CLI or a Git deploy:

```bash
npm install -g netlify-cli
netlify login
netlify init        # "Create & configure a new site"
netlify env:set APP_PASSWORD "your-team-password"
netlify deploy --build --prod
```

Or put this folder in a GitHub repository and use *Add new site > Import an existing project* on app.netlify.com; set `APP_PASSWORD` under Environment variables before the first deploy.

With a Git deploy, every merge into `main` is published automatically, and every pull request gets a deploy preview. If the repository is private, Netlify only builds commits and pull requests from members of the Netlify team; others show "Deploy failed" within seconds. Add them under *Team settings > Members*, make the repository public, or start the deploy by hand (*Deploys > Trigger deploy > Deploy site*).

The proxy only relays `GET /db/<TABLE>` (and `PUT` on `/db/REBB`, `/db/REBC`) to `*.midasit.com` hosts and never stores the key. To allow another host (for example a local Gen NX at `localhost`), set the env var `ALLOWED_HOSTS=localhost`.

## Notes

- Drawings are centreline sketches from the analysis model. Check them before issue.
- Column size in plan uses `vSIZE` from the section, or the size in the section name (e.g. `H300x150x6.5/9`, `K1 600x600`) for DB sections. Column orientation follows the beta angle.
- Collinear beam segments of the same section split by intermediate nodes are joined into one line with one label.
- Libraries are bundled in `public/vendor` (three.js 0.147, jsPDF 2.5.1, MIT licence), so it also works offline.

## Files

- `public/index.html` is the page structure only. Styles are in `style.css`, the start-up check in `boot.js`, the logo in `logo.svg` and the interface icons in `icons.svg`.
- `public/app.js` runs the interface; `project.js` saves and opens project files, the browser copy and the revision summary; `core.js` (plans, elevations, DXF), `rebar.js`, `shop.js` (shop drawing sheets and bar bending schedule by the standard detail), `viewer3d.js`, `render.js` (SVG, PDF), `bundle.js` (HTML export), `zip.js`, `demo.js` and `changelog.js` are its modules.

## Version log

Every release adds an entry at the top of `public/changelog.js` (version, date, who requested it, who edited it, the changes) and bumps `VERSION` there; copy the same entry into `CHANGELOG.md`. The start page shows the list, so drafters can see what changed.
