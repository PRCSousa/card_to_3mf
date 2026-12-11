# Card to 3MF

A zero-backend, client-side web studio that converts any image into a watertight, bi-colored 3D-printable card (`.3mf`) designed for face-down printing.

## Features

- **100% browser-based** — image processing, contour extraction, earcut triangulation, vertex welding, and DEFLATE `.3mf` packaging run locally in a Web Worker (your images never leave your device).
- **Watertight dual-material meshes** — generates flush-inlaid `Color_1_Base` (with recessed pockets) and `Color_2_Art` parts sharing exact boundary geometry.
- **Print-profile aware** — nozzle-scale morphological cleanup, tiny-island/pinhole filtering, automatic layer-height snapping, 63×88 mm poker/MTG card dimensions, rounded 3 mm or sharp 90° corners, and automatic face-down mirroring.
- **Synced theme** — matches [prcsousa.github.io](https://prcsousa.github.io/) with light/dark mode toggle persisted via `localStorage`.

## Run Locally

Open `index.html` directly in a browser, or serve locally (enables the background Web Worker):

```bash
python -m http.server 8000
```

Then visit `http://127.0.0.1:8000`.

## Deploy to GitHub Pages

1. Push this repository to GitHub (e.g. `PRCSousa/card_to_3mf`).
2. Go to **Settings → Pages → Build and deployment**.
3. Set **Source** to **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. Your app will be live at `https://prcsousa.github.io/<repo-name>/`.
