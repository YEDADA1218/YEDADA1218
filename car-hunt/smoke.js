// Live check that each source still answers, using the public example trip.
const { search } = require('./hunt');
search({ ...require('./trip.example.json'), alternatives: [] }).then(([r]) => {
  for (const s of r.sources) console.log(`${s.name}: ${s.error ?? s.count + ' offers'}`);
  if (r.sources.some((s) => s.error)) process.exitCode = 1;
});
