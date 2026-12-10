export async function createMarkdownFile(input: {
  title: string;
  content: string;
}) {
  document.body.dataset.savedTranscript = input.content;
  return 'archive-doc';
}
export async function openChatWithAgent(
  entity: { id: string },
  prompt: string
) {
  document.body.dataset.agentDraft = entity.id + ': ' + prompt;
}

export async function getMacroApiToken() {
  return 'fixture-api-token';
}
