# Border Detective

A 15-question country-border quiz for Quizzes Hub. Each question renders one
unlabeled country outline from the vendored `world-atlas` TopoJSON dataset.
Players form the country name from letter tiles. After every letter, the
remaining tiles are restricted to continuations that form a country of the same
answer length in the quiz dataset.

The visual direction comes from the Google Stitch project
`Country Border Letter Quiz — Quizzes Hub`, using its `Serene Explorer` design
system.

## Local preview

```bash
python3 -m http.server 4173
```

Open:

```text
http://127.0.0.1:4173/?preview=1
```

The preview bypass is accepted only on `localhost` and `127.0.0.1`.

## Validation

```bash
npm run check
```

