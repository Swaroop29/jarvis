// Test model: echoes the question back, streamed word by word like a real model.
export async function complete({ messages, onDelta }) {
  const said = String(messages.at(-1)?.content ?? '').replace(/[.!?]+$/, '');
  const text = `Test mode. You said: ${said}. This reply is streamed.`;
  if (onDelta) for (const w of text.split(/(?<= )/)) { onDelta(w); await new Promise((r) => setTimeout(r, 5)); }
  return text;
}
