// Offline test model: lets you try the HUD, voice and devices with no AI connected.
export async function complete({ messages }) {
  const last = messages.at(-1).content.replace(/[.?!]+$/, '');
  await new Promise((r) => setTimeout(r, 400));
  return `Test mode. You said: ${last}. Connect a real model in the admin panel to get proper answers.`;
}
