import { mergeDocuments } from './merge.js';

self.onmessage = async ({ data }) => {
  try {
    const bytes = await mergeDocuments(data);
    self.postMessage({ bytes }, [bytes.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
