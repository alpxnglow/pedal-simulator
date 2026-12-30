import { renderGuitar } from './guitar.js';
import { PATTERNS } from './patterns.js';
onmessage = ({ data }) => {
  const samples = renderGuitar(PATTERNS[data.pattern], data);
  postMessage({ id: data.id, samples }, [samples.buffer]);
};
