# Prototypes

Throwaway prototypes for exploring design decisions. Not shipped, not tested, not part of `src/`.

## Location

`prototypes/<area>/<name>.html` (or a small folder) — e.g. `prototypes/dashboard/design-tokens.html`.

Keep prototypes next to the area they explore so context is obvious.

## Running

- **HTML prototypes** (current): double-click the `.html` file, or open it in a browser. No build, no server, no dependencies. State lives in memory.
- **Vite prototypes** (if needed later): run `npm run dev` inside the prototype folder; requires a local `package.json` there. Prefer single HTML files unless interactivity demands a build.

## Rules

- Throwaway by default. Capture the winning decision on the map; leave the prototype on its branch, not in `main`.
- Variants switch via `?variant=` with a floating bottom bar and ←/→ keys.
- No persistence, no tests, no error handling beyond runnable.
- Mark throwaway clearly (this folder + branch name `prototype/<name>`).
