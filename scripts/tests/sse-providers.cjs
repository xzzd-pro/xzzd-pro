const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const assert = require("node:assert/strict")
const { test } = require("node:test")
const ts = require("typescript")

function compile(relPath) {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../..", relPath),
    "utf8"
  )
  return ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true
    }
  }).outputText
}

function makeByteStream(chunks) {
  let idx = 0
  return new ReadableStream({
    pull(controller) {
      if (idx < chunks.length) {
        controller.enqueue(chunks[idx++])
      } else {
        controller.close()
      }
    }
  })
}

function loadProviders(mockFetch) {
  const sseExports = {}
  vm.runInNewContext(compile("src/assistant/providers/sse.ts"), {
    exports: sseExports,
    TextDecoder,
    ReadableStream
  })

  const loadWithSse = (relPath) => {
    const exports = {}
    vm.runInNewContext(compile(relPath), {
      exports,
      fetch: mockFetch,
      TextDecoder,
      ReadableStream,
      require: (name) => {
        if (name === "./sse") return sseExports
        throw new Error("Unexpected require: " + name)
      }
    })
    return exports
  }

  return {
    sse: sseExports,
    openai: loadWithSse("src/assistant/providers/openai.ts"),
    anthropic: loadWithSse("src/assistant/providers/anthropic.ts"),
    google: loadWithSse("src/assistant/providers/google.ts")
  }
}

test("parseSseStream handles split multi-byte UTF-8 Chinese characters, CRLF, multi-line data, and comments", async () => {
  const { sse } = loadProviders()
  const payload = Buffer.from(
    ": keep-alive\r\n" +
      "event: message\r\n" +
      'data: {"text":"你好，浙大！"}\r\n' +
      "\r\n" +
      "data: line1\n" +
      "data: line2\n\n" +
      "data: [DONE]\n\n",
    "utf8"
  )
  // Split right inside a 3-byte UTF-8 Chinese character!
  const chunks = []
  for (let i = 0; i < payload.length; i += 2) {
    chunks.push(new Uint8Array(payload.subarray(i, i + 2)))
  }

  const events = []
  for await (const evt of sse.parseSseStream(makeByteStream(chunks))) {
    events.push({ ...evt })
  }
  assert.deepEqual(events, [
    { event: "message", data: '{"text":"你好，浙大！"}' },
    { data: "line1\nline2" },
    { data: "[DONE]" }
  ])
})

test("parseSseStream aborts immediately when AbortSignal fires", async () => {
  const { sse } = loadProviders()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(async () => {
    for await (const _ of sse.parseSseStream(
      makeByteStream([]),
      controller.signal
    )) {
      // should not yield
    }
  }, /STREAM_ABORTED/)
})

test("OpenAI native provider streams SSE chunks and surfaces structured API errors", async () => {
  const calls = []
  const { openai } = loadProviders(async (url, init) => {
    calls.push({ url, init })
    if (url.includes("error")) {
      return {
        ok: false,
        status: 400,
        statusText: "Bad Request",
        headers: new Headers(),
        text: async () => '{"code":20015,"message":"not a valid image"}'
      }
    }
    const sseBytes = Buffer.from(
      'data: {"choices":[{"delta":{"content":"求是"}}]}\n\n' +
        'data: {"choices":[{"delta":{"content":"创新"}}]}\n\n' +
        "data: [DONE]\n\n",
      "utf8"
    )
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body: makeByteStream([new Uint8Array(sseBytes)])
    }
  })

  const model = openai.createOpenAICompatibleModel({
    apiKey: "sk-test",
    model: "gpt-4o",
    baseUrl: "https://api.example.com/v1"
  })
  let out = ""
  for await (const chunk of model.stream([{ role: "user", content: "hi" }])) {
    out += chunk.content
  }
  assert.equal(out, "求是创新")
  assert.equal(calls[0].url, "https://api.example.com/v1/chat/completions")

  const errModel = openai.createOpenAICompatibleModel({
    apiKey: "sk-test",
    model: "gpt-4o",
    baseUrl: "https://error.example.com/v1"
  })
  await assert.rejects(async () => {
    for await (const _ of errModel.stream([{ role: "user", content: "hi" }])) {
      // noop
    }
  }, /20015/)
})

test("Anthropic and Google Gemini native providers map multimodal payloads and stream SSE", async () => {
  const bodies = []
  const { anthropic, google } = loadProviders(async (url, init) => {
    bodies.push({ url, body: JSON.parse(init.body) })
    if (url.includes("anthropic")) {
      const sseBytes = Buffer.from(
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude回复"}}\n\n',
        "utf8"
      )
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/event-stream" }),
        body: makeByteStream([new Uint8Array(sseBytes)])
      }
    }
    const geminiSse = Buffer.from(
      'data: {"candidates":[{"content":{"parts":[{"text":"Gemini回复"}]}}]}\n\n',
      "utf8"
    )
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
      body: makeByteStream([new Uint8Array(geminiSse)])
    }
  })

  const messages = [
    { role: "system", content: "你是课程助教" },
    {
      role: "user",
      content: [
        { type: "text", text: "看图" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }
      ]
    }
  ]

  const claude = anthropic.createAnthropicModel({
    apiKey: "ant-key",
    model: "claude-sonnet-4-5"
  })
  let claudeOut = ""
  for await (const c of claude.stream(messages)) claudeOut += c.content
  assert.equal(claudeOut, "Claude回复")
  assert.equal(bodies[0].body.system, "你是课程助教")
  assert.equal(bodies[0].body.messages[0].content[1].type, "image")
  assert.equal(
    bodies[0].body.messages[0].content[1].source.media_type,
    "image/png"
  )

  const gemini = google.createGoogleModel({
    apiKey: "gem-key",
    model: "gemini-2.5-flash"
  })
  let geminiOut = ""
  for await (const c of gemini.stream(messages)) geminiOut += c.content
  assert.equal(geminiOut, "Gemini回复")
  assert.equal(bodies[1].body.systemInstruction.parts[0].text, "你是课程助教")
  assert.equal(
    bodies[1].body.contents[0].parts[1].inlineData.mimeType,
    "image/png"
  )
})
