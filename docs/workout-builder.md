# Workout builder implementation

The desktop app uses a local adaptation of the single-session code from [SteffenR’s zwoWorkoutBuilder, v0.5.1](https://github.com/steffenr/zwo-workout-builder/tree/715bc142a839a1c9bf3af5869eb4853732ac280f). The upstream snapshot does not contain a licence file. Confirm permission for the code and derived workout data before distributing a build containing them.

## Source and updates

- In `ui/js/builder/engine`, `single.js` combines the single-session generation and athlete model from `src/engine/plan.js` with the library/composition selection in `workout.js`. No plan, naming, ZIP, icTrainer, browser UI or service worker code is needed.
- `blocks.js`, `rng.js`, `library.js` and `compose.js` are adapted from the corresponding engine files. Keep the short-session formats, sub-minute filler, explicit focus priority and opt-in endurance cadence changes when refreshing. `metrics.js` contains only timeline, effort detection and normalized power helpers from `src/core/zwo.js`. The Rust reader remains the only XML parser.
- `data.json` loads from the app origin on first generation. It contains numeric power structures, category information and work dose anchors. The generation logic does not need workout titles, descriptions, plan names or the source archive.

To refresh the data, run this from the trainer repo with the upstream checkout path as the last argument. Review schema changes and the tests before accepting an update.

```sh
node --input-type=module - /path/to/zwo-workout-builder <<'JS'
import fs from 'node:fs';
const get = key => JSON.parse(fs.readFileSync(process.argv[2] + '/data/' + key + '.json'));
const library = get('library')
  .filter(w => ['tempo','sweetspot','threshold','vo2max','anaerobic','sprint'].includes(w.primary))
  .map(({primary,level,flags,workMin,blocks}, id) => ({id,primary,level,flags,workMin:{[primary]:workMin[primary]},blocks}));
fs.writeFileSync('ui/js/builder/engine/data.json', JSON.stringify({library,rules:{workDoseMin:get('rules').workDoseMin}}) + '\n');
JS
node --test scripts/builder.test.mjs
npx -y -p playwright node scripts/shots/builder.mjs
```

## File format

Each document has a title and an ordered array of blocks. A block has a repeat count and one or more flat steps. A step uses the power fractions, duration in seconds, cadence and relative messages of a Rust segment. The UI expands repeats for the chart, including every recovery. The writer emits the expanded steps as standard ZWO elements and keeps the grouped document in a versioned XML comment. The optional generator recipe includes category, minutes, intensity, cadence option and seed. Rider information stays in the profile.

The scan checks the marker only. Editing an existing file requires a direct child of `My Workouts`, an identical re-encoding of the document and a matching content revision on save. A changed or unsupported file can still be imported via the Rust parser as a copy. New files are published from a synced temporary file with a hard link to avoid overwriting a concurrent creation. This requires a filesystem with hard-link support. Replacements use rename. The library cache is invalidated before the UI rescans.
