# SKREWBOX v1

Chop-and-screw web toy. Vite + TypeScript + Web Audio + WebGL. No backend.

```bash
npm install
npm run dev        # local
npm run build      # tsc + vite -> dist/
```

Deploy (from this folder, logged in to Vercel):

```bash
npx vercel --prod --scope thekitandersons-projects
npx vercel domains add skrewbox.kitanderson.fun
```

Layout: `src/audio` (engine, decks, analysis, demo loop), `src/actions.ts` (the only API
UI/keys/MIDI may call), `src/input` (keyboard adapter; MIDI adapter goes here),
`src/ui`, `src/visual`.
