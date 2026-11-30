"use client";

import { useState } from "react";
import AntaresPanel from "@/shared/components/AntaresPanel";
import { cn } from "@/shared/utils/cn";

const TABS = [
  { id: "quickstart", label: "Quick Start", icon: "rocket_launch" },
  { id: "authentication", label: "Authentication", icon: "key" },
  { id: "endpoints", label: "Endpoints", icon: "api" },
  { id: "examples", label: "Examples", icon: "code" },
  { id: "errors", label: "Error Codes", icon: "warning" },
];

const ENDPOINTS = [
  {
    method: "POST",
    path: "/v1/chat/completions",
    desc: "Create a chat completion with any AI model",
    category: "Chat",
  },
  {
    method: "POST",
    path: "/v1/completions",
    desc: "Create a text completion",
    category: "Completions",
  },
  {
    method: "GET",
    path: "/v1/models",
    desc: "List all available AI models",
    category: "Models",
  },
  {
    method: "POST",
    path: "/v1/embeddings",
    desc: "Create embeddings from text",
    category: "Embeddings",
  },
  {
    method: "POST",
    path: "/v1/images/generations",
    desc: "Generate images from text prompts",
    category: "Images",
  },
  {
    method: "GET",
    path: "/v1/pricing",
    desc: "List model prices in USD per 1M tokens",
    category: "Pricing",
  },
];

function CodeBlock({ code, language = "bash" }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative group">
      <div className="absolute top-2 right-2 z-10">
        <button
          onClick={handleCopy}
          className="size-7 rounded-lg border-2 border-border bg-surface flex items-center justify-center text-text-muted hover:text-text-main hover:bg-surface-2 shadow-[1.5px_1.5px_0_var(--color-border)] transition-all opacity-0 group-hover:opacity-100"
        >
          <span className="material-symbols-outlined text-[14px]">
            {copied ? "check" : "content_copy"}
          </span>
        </button>
      </div>
      <pre className="bg-black/40 border-2 border-border rounded-lg p-4 overflow-x-auto font-mono text-[13px] leading-relaxed shadow-[2px_2px_0_var(--color-border)]">
        <code className="text-green-400">{code}</code>
      </pre>
    </div>
  );
}

function MethodBadge({ method }) {
  const colors = {
    GET: "bg-blue-500/10 text-blue-400 border-blue-500/30",
    POST: "bg-green-500/10 text-green-400 border-green-500/30",
    PUT: "bg-yellow-500/10 text-yellow-400 border-yellow-500/30",
    DELETE: "bg-red-500/10 text-red-400 border-red-500/30",
  };

  return (
    <span
      className={cn(
        "px-2 py-0.5 rounded border-2 font-mono text-[11px] font-bold uppercase tracking-wider shadow-[1px_1px_0_var(--color-border)]",
        colors[method] || "bg-gray-500/10 text-gray-400 border-gray-500/30"
      )}
    >
      {method}
    </span>
  );
}

function EndpointCard({ endpoint }) {
  return (
    <div className="bg-surface border-2 border-border rounded-lg p-4 hover:bg-surface-2 transition-colors shadow-[2px_2px_0_var(--color-border)] hover:shadow-[3px_3px_0_var(--color-border)] hover:translate-x-[-1px] hover:translate-y-[-1px]">
      <div className="flex items-start gap-3">
        <div className="mt-0.5">
          <MethodBadge method={endpoint.method} />
        </div>
        <div className="flex-1 min-w-0">
          <code className="text-text-main font-mono text-sm font-semibold block mb-1">
            {endpoint.path}
          </code>
          <p className="text-text-muted text-xs leading-relaxed">{endpoint.desc}</p>
        </div>
        <span className="px-2 py-0.5 bg-primary/10 text-primary text-[10px] font-mono font-bold uppercase tracking-wider border border-primary/30 rounded">
          {endpoint.category}
        </span>
      </div>
    </div>
  );
}

export default function ApiDocsClient() {
  const [activeTab, setActiveTab] = useState("quickstart");

  return (
    <div className="container mx-auto max-w-6xl px-4 py-6 space-y-6">
      {}
      <div className="relative overflow-hidden bg-gradient-to-br from-surface via-surface-2 to-surface border-2 border-border rounded-2xl p-8 shadow-[4px_4px_0_var(--color-border)]">
        <div className="relative z-10">
          <div className="flex items-center gap-3 mb-3">
            <div className="size-12 rounded-xl border-2 border-border bg-primary/10 shadow-[2px_2px_0_var(--color-border)] flex items-center justify-center">
              <span className="material-symbols-outlined text-[28px] text-primary">
                api
              </span>
            </div>
            <div>
              <p className="text-[10px] text-text-muted font-mono uppercase tracking-widest">
                ROUTERMOD · AI GATEWAY
              </p>
              <h1 className="text-3xl font-bold text-text-main uppercase tracking-wide" style={{ fontFamily: "var(--font-terminator, monospace)" }}>
                API Documentation
              </h1>
            </div>
          </div>
          <p className="text-text-muted text-sm leading-relaxed max-w-2xl">
            One endpoint for every AI model. Copy the base URL, create an API key,
            and use it in any OpenAI-compatible client.
          </p>
        </div>
        
        {}
        <div className="absolute inset-0 opacity-5 pointer-events-none">
          <div
            className="w-full h-full"
            style={{
              backgroundImage: `
                linear-gradient(var(--color-border) 1px, transparent 1px),
                linear-gradient(90deg, var(--color-border) 1px, transparent 1px)
              `,
              backgroundSize: "20px 20px",
            }}
          />
        </div>
      </div>

      {}
      <div className="flex gap-2 overflow-x-auto pb-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={cn(
              "flex items-center gap-2 px-4 py-2 rounded-lg border-2 font-mono text-sm font-semibold uppercase tracking-wider transition-all whitespace-nowrap shadow-[2px_2px_0_var(--color-border)]",
              activeTab === tab.id
                ? "bg-primary text-white border-primary translate-y-0"
                : "bg-surface text-text-muted border-border hover:bg-surface-2 hover:text-text-main"
            )}
          >
            <span className="material-symbols-outlined text-[18px]">{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </div>

      {}
      <div className="space-y-6">
        {activeTab === "quickstart" && (
          <>
            <AntaresPanel
              title="Quick Start"
              subtitle="Get started with RouterMod API in 60 seconds"
              icon="play_circle"
            >
              <div className="space-y-6">
                {}
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="size-8 rounded-lg bg-primary/10 border-2 border-primary/30 flex items-center justify-center font-bold text-primary font-mono text-sm shadow-[1.5px_1.5px_0_var(--color-border)]">
                      1
                    </div>
                    <h3 className="font-mono font-bold text-text-main uppercase tracking-wide">
                      Get Your API Key
                    </h3>
                  </div>
                  <p className="text-sm text-text-muted mb-3 leading-relaxed">
                    Navigate to the Endpoint page and create a new API key. Keep it secure.
                  </p>
                </div>

                {}
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="size-8 rounded-lg bg-primary/10 border-2 border-primary/30 flex items-center justify-center font-bold text-primary font-mono text-sm shadow-[1.5px_1.5px_0_var(--color-border)]">
                      2
                    </div>
                    <h3 className="font-mono font-bold text-text-main uppercase tracking-wide">
                      Choose Your Base URL
                    </h3>
                  </div>
                  <p className="text-sm text-text-muted mb-3 leading-relaxed">
                    Use our gateway endpoint as your OpenAI base URL:
                  </p>
                  <CodeBlock code="https://api.routermod.com/v1" />
                </div>

                {}
                <div>
                  <div className="flex items-center gap-2 mb-3">
                    <div className="size-8 rounded-lg bg-primary/10 border-2 border-primary/30 flex items-center justify-center font-bold text-primary font-mono text-sm shadow-[1.5px_1.5px_0_var(--color-border)]">
                      3
                    </div>
                    <h3 className="font-mono font-bold text-text-main uppercase tracking-wide">
                      Make Your First Request
                    </h3>
                  </div>
                  <p className="text-sm text-text-muted mb-3 leading-relaxed">
                    Send a chat completion request using curl:
                  </p>
                  <CodeBlock
                    code={`curl https://api.routermod.com/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -d '{
    "model": "gpt-4",
    "messages": [
      {"role": "user", "content": "Hello, world!"}
    ]
  }'`}
                  />
                </div>
              </div>
            </AntaresPanel>
          </>
        )}

        {activeTab === "authentication" && (
          <AntaresPanel
            title="Authentication"
            subtitle="Secure your API requests with API keys"
            icon="key"
          >
            <div className="space-y-6">
              <div>
                <h3 className="font-mono font-bold text-text-main mb-2 uppercase tracking-wide text-sm">
                  API Key Authentication
                </h3>
                <p className="text-sm text-text-muted mb-4 leading-relaxed">
                  RouterMod uses API keys to authenticate requests. Include your API key in
                  the <code className="px-1.5 py-0.5 bg-black/40 border border-border rounded text-green-400 font-mono text-xs">Authorization</code> header:
                </p>
                <CodeBlock
                  code={`Authorization: Bearer YOUR_API_KEY`}
                />
              </div>

              <div className="bg-yellow-500/5 border-2 border-yellow-500/30 rounded-lg p-4">
                <div className="flex gap-3">
                  <span className="material-symbols-outlined text-yellow-400 text-[20px]">
                    warning
                  </span>
                  <div>
                    <p className="font-mono font-bold text-yellow-400 text-sm mb-1 uppercase tracking-wide">
                      Keep Your Keys Secret
                    </p>
                    <p className="text-xs text-text-muted leading-relaxed">
                      Never expose your API keys in client-side code, public repositories,
                      or version control. Use environment variables instead.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm">
                  Example in Different Languages
                </h3>
                <div className="space-y-3">
                  <div>
                    <p className="text-xs text-text-muted mb-2 font-mono uppercase tracking-wider">
                      Python
                    </p>
                    <CodeBlock
                      code={`import openai

openai.api_key = "YOUR_API_KEY"
openai.api_base = "https://api.routermod.com/v1"

response = openai.ChatCompletion.create(
  model="gpt-4",
  messages=[{"role": "user", "content": "Hello!"}]
)`}
                    />
                  </div>

                  <div>
                    <p className="text-xs text-text-muted mb-2 font-mono uppercase tracking-wider">
                      JavaScript / Node.js
                    </p>
                    <CodeBlock
                      code={`import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.ROUTERMOD_API_KEY,
  baseURL: 'https://api.routermod.com/v1'
});

const completion = await client.chat.completions.create({
  model: 'gpt-4',
  messages: [{ role: 'user', content: 'Hello!' }]
});`}
                    />
                  </div>
                </div>
              </div>
            </div>
          </AntaresPanel>
        )}

        {activeTab === "endpoints" && (
          <AntaresPanel
            title="API Endpoints"
            subtitle="Complete reference of available API endpoints"
            icon="api"
          >
            <div className="space-y-3">
              {ENDPOINTS.map((endpoint, idx) => (
                <EndpointCard key={idx} endpoint={endpoint} />
              ))}
            </div>

            <div className="mt-6 pt-6 border-t-2 border-border">
              <h3 className="font-mono font-bold text-text-main mb-4 uppercase tracking-wide text-sm">
                Base URL
              </h3>
              <CodeBlock code="https://api.routermod.com/v1" />
              <p className="text-xs text-text-muted mt-3 leading-relaxed">
                All endpoints are relative to this base URL. RouterMod is fully compatible
                with OpenAI&apos;s API specification.
              </p>
            </div>
          </AntaresPanel>
        )}

        {activeTab === "examples" && (
          <AntaresPanel
            title="Code Examples"
            subtitle="Real-world examples and use cases"
            icon="code"
          >
            <div className="space-y-6">
              <div>
                <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-primary">
                    chat
                  </span>
                  Chat Completion
                </h3>
                <CodeBlock
                  code={`curl https://api.routermod.com/v1/chat/completions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4",
    "messages": [
      {
        "role": "system",
        "content": "You are a helpful assistant."
      },
      {
        "role": "user",
        "content": "Explain quantum computing in simple terms."
      }
    ],
    "temperature": 0.7,
    "max_tokens": 500
  }'`}
                />
              </div>

              <div>
                <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-primary">
                    stream
                  </span>
                  Streaming Response
                </h3>
                <CodeBlock
                  code={`curl https://api.routermod.com/v1/chat/completions \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-3.5-turbo",
    "messages": [
      {"role": "user", "content": "Write a haiku about coding"}
    ],
    "stream": true
  }'`}
                />
              </div>

              <div>
                <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-primary">
                    list
                  </span>
                  List Available Models
                </h3>
                <CodeBlock
                  code={`curl https://api.routermod.com/v1/models \\
  -H "Authorization: Bearer YOUR_API_KEY"`}
                />
              </div>

              <div>
                <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm flex items-center gap-2">
                  <span className="material-symbols-outlined text-[18px] text-primary">
                    image
                  </span>
                  Generate Images
                </h3>
                <CodeBlock
                  code={`curl https://api.routermod.com/v1/images/generations \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "prompt": "A futuristic cyberpunk city at night",
    "n": 1,
    "size": "1024x1024"
  }'`}
                />
              </div>
            </div>
          </AntaresPanel>
        )}

        {activeTab === "errors" && (
          <AntaresPanel
            title="Error Codes"
            subtitle="Understanding API error responses"
            icon="warning"
          >
            <div className="space-y-4">
              {[
                {
                  code: "401",
                  title: "Unauthorized",
                  desc: "Invalid or missing API key. Check your Authorization header.",
                  color: "red",
                },
                {
                  code: "429",
                  title: "Rate Limit Exceeded",
                  desc: "Too many requests. Wait before making additional requests.",
                  color: "yellow",
                },
                {
                  code: "400",
                  title: "Bad Request",
                  desc: "Invalid request format or missing required parameters.",
                  color: "orange",
                },
                {
                  code: "500",
                  title: "Internal Server Error",
                  desc: "Something went wrong on our end. Please try again later.",
                  color: "purple",
                },
                {
                  code: "503",
                  title: "Service Unavailable",
                  desc: "The upstream AI provider is temporarily unavailable.",
                  color: "blue",
                },
              ].map((error) => (
                <div
                  key={error.code}
                  className="bg-surface border-2 border-border rounded-lg p-4 shadow-[2px_2px_0_var(--color-border)]"
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`px-3 py-1 rounded-lg border-2 font-mono font-bold text-sm ${
                        error.color === "red"
                          ? "bg-red-500/10 text-red-400 border-red-500/30"
                          : error.color === "yellow"
                          ? "bg-yellow-500/10 text-yellow-400 border-yellow-500/30"
                          : error.color === "orange"
                          ? "bg-orange-500/10 text-orange-400 border-orange-500/30"
                          : error.color === "purple"
                          ? "bg-purple-500/10 text-purple-400 border-purple-500/30"
                          : "bg-blue-500/10 text-blue-400 border-blue-500/30"
                      }`}
                    >
                      {error.code}
                    </div>
                    <div className="flex-1">
                      <h4 className="font-mono font-bold text-text-main text-sm mb-1">
                        {error.title}
                      </h4>
                      <p className="text-xs text-text-muted leading-relaxed">{error.desc}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 pt-6 border-t-2 border-border">
              <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm">
                Error Response Format
              </h3>
              <CodeBlock
                code={`{
  "error": {
    "message": "Invalid API key provided",
    "type": "invalid_request_error",
    "code": "invalid_api_key"
  }
}`}
              />
            </div>

            <div className="mt-6 pt-6 border-t-2 border-border">
              <h3 className="font-mono font-bold text-text-main mb-3 uppercase tracking-wide text-sm">
                Unsupported Input Warning
              </h3>
              <p className="text-xs text-text-muted leading-relaxed mb-3">
                Jika model tidak mendukung image, audio, atau PDF, input tersebut dihapus otomatis dan diganti placeholder teks. Respons tetap sukses (200) dan menyertakan field <code className="font-mono">warning</code> agar client tahu. Untuk streaming, warning dikirim sebagai chunk SSE pertama dengan <code className="font-mono">choices: []</code>.
              </p>
              <CodeBlock
                code={`{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "choices": [...],
  "warning": "provider/model does not support image input. Unsupported input was omitted and replaced with a text placeholder."
}`}
              />
            </div>
          </AntaresPanel>
        )}
      </div>
    </div>
  );
}
