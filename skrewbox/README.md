# SKREWBOX v1

Chop-and-screw web toy. Vite + TypeScript + Web Audio + WebGL. No backend.

```bash
npm install
npm run dev        # local
npm run build      # tsc + vite -> dist/
```

Deploy: push to `main`. The Vercel project `skrewbox` (Root Directory `skrewbox`)
builds it and serves it at www.kitanderson.fun (apex redirects) and skrewbox.vercel.app.

Layout: `src/audio` (engine, decks, analysis, demo loop), `src/actions.ts` (the only API
UI/keys/MIDI may call), `src/input` (keyboard adapter; MIDI adapter goes here),
`src/ui`, `src/visual`.
