
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const STRIP_THINKING_MODELS = new Set([
  'cc/claude-opus-5.5',
  'kiro/claude-sonnet-4.5-thinking-agentic'
]);

export function shouldStripThinking(model) {
  return STRIP_THINKING_MODELS.has(model);
}

function stripThinkingFromText(text) {
  if (!text) return text;
  return text.replace(/<thinking>[\s\S]*?<\/thinking>\n?/g, '');
}

export async function stripThinkingFromSSE(response, model) {
  if (!shouldStripThinking(model)) {
    return response;
  }

  const cloned = response.clone();
  
  const contentType = response.headers.get('content-type') || '';
  
  if (!contentType.includes('text/event-stream')) {
    try {
      const json = await cloned.json();
      if (json.choices?.[0]?.message?.content) {
        json.choices[0].message.content = stripThinkingFromText(json.choices[0].message.content);
      }
      return new Response(JSON.stringify(json), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    } catch {
      return response;
    }
  }

  const originalStream = response.body;
  let buffer = '';
  let inThinking = false;

  const transformedStream = new ReadableStream({
    async start(controller) {
      const reader = originalStream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value, { stream: true });
          buffer += chunk;

          const lines = buffer.split('\n\n');
          buffer = lines.pop() || '';

          for (const message of lines) {
            if (!message.trim()) continue;

            const dataMatch = message.match(/^data: (.+)$/m);
            if (!dataMatch) {
              controller.enqueue(encoder.encode(message + '\n\n'));
              continue;
            }

            let data;
            try {
              data = JSON.parse(dataMatch[1]);
            } catch {
              controller.enqueue(encoder.encode(message + '\n\n'));
              continue;
            }

            if (dataMatch[1] === '[DONE]') {
              controller.enqueue(encoder.encode(message + '\n\n'));
              continue;
            }

            if (data.choices?.[0]?.delta?.content) {
              let content = data.choices[0].delta.content;
              
              if (inThinking) {
                const endIdx = content.indexOf('</thinking>');
                if (endIdx >= 0) {
                  inThinking = false;
                  content = content.slice(endIdx + 11).replace(/^\n/, '');
                } else {
                  content = '';
                }
              } else {
                const startIdx = content.indexOf('<thinking>');
                if (startIdx >= 0) {
                  const endIdx = content.indexOf('</thinking>', startIdx + 10);
                  if (endIdx >= 0) {
                    content = content.slice(0, startIdx) + content.slice(endIdx + 11).replace(/^\n/, '');
                  } else {
                    inThinking = true;
                    content = content.slice(0, startIdx);
                  }
                }
              }

              data.choices[0].delta.content = content;
            }

            const newMessage = `data: ${JSON.stringify(data)}\n\n`;
            controller.enqueue(encoder.encode(newMessage));
          }
        }

        if (buffer.trim()) {
          controller.enqueue(encoder.encode(buffer));
        }

        controller.close();
      } catch (error) {
        controller.error(error);
      } finally {
        reader.releaseLock();
      }
    }
  });

  return new Response(transformedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  });
}
