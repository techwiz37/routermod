import test from "node:test";
import assert from "node:assert/strict";
import { prepareFreePiImages } from "../open-sse/services/freepiVision.js";
import { getCapabilitiesForModel } from "../open-sse/providers/capabilities.js";

const imageData = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqnkAAAAASUVORK5CYII=";

function imageRequest() {
  return {
    messages: [{
      role: "user",
      content: [
        { type: "text", text: "What color is the object?" },
        { type: "image_url", image_url: { url: `data:image/png;base64,${imageData}` } },
      ],
    }],
  };
}

test("FreePi vision reads uploaded image data and replaces it with its description", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ text: "The object is red." }), { status: 200 });
  };
  const body = imageRequest();

  const result = await prepareFreePiImages(body, {
    fetchImpl,
    bridgeBaseUrl: "http://127.0.0.1:8787/v1/chat/completions",
  });

  assert.deepEqual(result, { count: 1 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8787/tools/vision");
  assert.equal(calls[0].body.media_type, "image/png");
  assert.equal(calls[0].body.image_b64, imageData);
  assert.equal(calls[0].body.question, "What color is the object?");
  assert.deepEqual(body.messages[0].content[1], {
    type: "text",
    text: "[Image attachment 1]\nThe object is red.",
  });
});

test("FreePi reuses successful vision results and surfaces bridge errors", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ text: "A blue square." }), { status: 200 });
  };
  const first = imageRequest();
  const second = imageRequest();
  first.messages[0].content[0].text = "Describe any shapes.";
  second.messages[0].content[0].text = "Describe any shapes.";

  await prepareFreePiImages(first, { fetchImpl });
  await prepareFreePiImages(second, { fetchImpl });
  assert.equal(calls, 1);

  const failed = imageRequest();
  failed.messages[0].content[0].text = "Read the text in this image.";
  const result = await prepareFreePiImages(failed, {
    fetchImpl: async () => new Response(
      JSON.stringify({ error: { message: "vision model unavailable" } }),
      { status: 503 },
    ),
  });
  assert.equal(result.status, 503);
  assert.match(result.error, /vision model unavailable/);
  assert.equal(failed.messages[0].content[1].type, "image_url");
});

test("FreePi injects the internal description when no bridge fetch is supplied", async () => {
  const body = imageRequest();
  body.messages[0].content[0].text = "Which colour dominates this picture?";
  const result = await prepareFreePiImages(body, {
    bridgeBaseUrl: "http://127.0.0.1:1/v1/chat/completions",
    internalVision: true,
    internalVisionImpl: async ({ question }) => {
      assert.equal(question, "Which colour dominates this picture?");
      return { text: "The dominant colour is red." };
    },
  });

  assert.deepEqual(result, { count: 1 });
  assert.equal(body.messages[0].content[1].type, "text");
  assert.match(body.messages[0].content[1].text, /The dominant colour is red/);
});

test("FreePi falls back to an internal vision model when the bridge has no vision endpoint", async () => {
  const body = imageRequest();
  body.messages[0].content[0].text = "Which colour is the object in this picture?";
  let bridgeCalls = 0;
  const result = await prepareFreePiImages(body, {
    fetchImpl: async () => {
      bridgeCalls += 1;
      return new Response(JSON.stringify({ endpoints: ["/v1/models"] }), { status: 404 });
    },
    internalVision: true,
    internalVisionImpl: async ({ mediaType, imageBase64, question }) => {
      assert.equal(mediaType, "image/png");
      assert.equal(question, "Which colour is the object in this picture?");
      assert.ok(imageBase64.length > 0);
      return { text: "The object is red." };
    },
  });

  assert.deepEqual(result, { count: 1 });
  assert.equal(bridgeCalls, 1);
  assert.equal(body.messages[0].content[1].type, "text");
  assert.match(body.messages[0].content[1].text, /The object is red/);
});

test("FreePi advertises effective vision support for the bridged image path", () => {
  assert.equal(getCapabilitiesForModel("freepi", "gpt-oss-20b").vision, true);
  assert.equal(getCapabilitiesForModel("fr", "glm-5.3-flash").vision, true);
});
