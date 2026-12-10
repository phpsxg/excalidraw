import { expect, it } from "vitest";

import { chatErrorMessage } from "./errors";

it("distinguishes model balance, model authentication and MCP access failures", () => {
  expect(chatErrorMessage({ code: "MODEL_HTTP_402" }, 502)).toContain("余额");
  expect(chatErrorMessage({ code: "MODEL_HTTP_401" }, 502)).toContain(
    "模型密钥",
  );
  expect(chatErrorMessage({ code: "MCP_HTTP_401" }, 502)).toContain("MCP_KEY");
  expect(chatErrorMessage({ code: "MCP_HTTP_403" }, 502)).toContain("部署保护");
  expect(chatErrorMessage({ code: "MODEL_HTTP_503" }, 502)).toContain(
    "MODEL_HTTP_503",
  );
});

it("never renders untrusted upstream error text", () => {
  expect(
    chatErrorMessage(
      { error: "secret-provider-payload", code: "unknown" },
      502,
    ),
  ).not.toContain("secret-provider-payload");
  expect(chatErrorMessage({ code: "CHAT_NOT_CONFIGURED" }, 503)).toContain(
    "配置",
  );
});
