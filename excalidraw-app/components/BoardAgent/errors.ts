export function chatErrorMessage(
  data: {
    code?: unknown;
    error?: unknown;
    missingFields?: unknown;
    invalidFields?: unknown;
  },
  status: number,
) {
  if (data.code === "CHAT_NOT_CONFIGURED") {
    const allowed = [
      "CHAT_PASSWORD",
      "CHAT_API_URL",
      "CHAT_API_KEY",
      "CHAT_MODEL",
      "BOARD_MCP_URL",
      "MCP_KEY",
    ];
    const fields = (value: unknown) =>
      Array.isArray(value)
        ? allowed.filter((field) => value.includes(field))
        : [];
    const missing = fields(data.missingFields);
    const invalid = fields(data.invalidFields);
    if (missing.length || invalid.length) {
      return `聊天服务配置不完整，请在 Vercel 环境变量中检查：${[
        missing.length ? `缺少：${missing.join("、")}` : "",
        invalid.length ? `格式错误：${invalid.join("、")}` : "",
      ]
        .filter(Boolean)
        .join("；")}。保存后重新部署。（CHAT_NOT_CONFIGURED）`;
    }
  }
  const messages: Record<string, string> = {
    CHAT_NOT_CONFIGURED:
      "聊天服务配置不完整，请检查 Vercel 的模型与 MCP 环境变量。",
    CHAT_TIMEOUT: "模型或白板服务响应超时，请稍后重试。",
    TOOL_LIMIT: "这次任务步骤较多，请拆成更小的问题后重试。",
    MCP_HTTP_401: "白板工具服务验证失败，请确认 MCP_KEY 配置一致。",
    MCP_HTTP_403: "白板工具服务拒绝访问，请检查 Vercel 部署保护与 MCP 地址。",
    MCP_HTTP_404:
      "未找到白板工具接口，请检查 BOARD_MCP_URL 是否以 /api/mcp 结尾。",
    MCP_NETWORK: "暂时无法连接白板工具服务，请检查 BOARD_MCP_URL。",
    MCP_PROTOCOL: "白板工具服务返回异常，请检查 MCP 部署。",
    MCP_INVALID_RESPONSE:
      "白板工具接口返回格式异常，请检查地址是否指向 /api/mcp。",
    MODEL_HTTP_400: "模型拒绝了请求，请核对 CHAT_MODEL 和聊天接口格式。",
    MODEL_HTTP_401: "模型密钥验证失败，请检查 CHAT_API_KEY。",
    MODEL_HTTP_402: "模型账户余额不足，请到模型服务商控制台查看 API 余额。",
    MODEL_HTTP_403: "模型服务拒绝访问，请检查 API Key 的模型权限。",
    MODEL_HTTP_404: "未找到模型或聊天接口，请检查 CHAT_API_URL 和 CHAT_MODEL。",
    MODEL_HTTP_422: "模型请求格式不兼容，请核对接口与模型配置。",
    MODEL_HTTP_429: "模型请求受到限流，请稍后再试并查看账户额度。",
    MODEL_NETWORK: "暂时无法连接模型服务，请检查 CHAT_API_URL。",
    MODEL_INVALID_RESPONSE: "模型返回的数据无法识别，请确认使用聊天接口。",
  };
  if (typeof data.code === "string" && messages[data.code]) {
    return `${messages[data.code]}（${data.code}）`;
  }
  if (
    typeof data.code === "string" &&
    /^(MCP|MODEL)_HTTP_\d{3}$/.test(data.code)
  ) {
    const service = data.code.startsWith("MODEL_")
      ? "模型服务"
      : "白板工具服务";
    return `${service}暂时出错，请稍后重试。（${data.code}）`;
  }
  if (status === 429) {
    return "请求过于频繁，请稍后重试。";
  }
  if (status === 503) {
    return "聊天服务配置不完整或暂时不可用，请检查服务端配置。";
  }
  return "对话暂时不可用，请重试。您的问题已保留。";
}
