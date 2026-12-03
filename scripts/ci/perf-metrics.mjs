import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [input, output] = process.argv.slice(2);
const services = ["auth", "chat", "media", "presence", "gateway"];
const allowed = /^molotalk_(?:process_info|http_requests_total|http_request_duration_seconds_(?:bucket|sum|count)|dependency_up|dependency_checks_total|steps_total|step_duration_seconds_(?:bucket|sum|count)|ws_connections|ws_queue_utilization_(?:bucket|sum|count))(?=\{| )/u;
const labels = /^(?:auth|chat|media|presence|gateway|health|readiness|\/ws|\/metrics|unmatched|self|nats|redis|postgres|s3|ok|error|client_error|server_error|recovered|stale|denied|full|unavailable|check_\d{1,2}|message_save|attachment_link|publish|broker_receive|broker_connection|fanout|ws_delivery|\/molotalk\.v1\.[A-Z][A-Za-z]{0,60}Service\/[A-Z][A-Za-z]{0,60}|\+Inf|\d+(?:\.\d+)?)$/u;
const safeLine = /^(molotalk_[a-z0-9_]+)(?:\{((?:[a-z_]+="[^"\\]*",?)+)\})? -?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/u;
for (const service of services) {
  const filtered = readFileSync(join(input, service + ".metrics"), "utf8").split("\n").filter((line) => {
    if (!allowed.test(line)) return false;
    const match = safeLine.exec(line);
    return match && [...(match[2] ?? "").matchAll(/([a-z_]+)="([^"]*)"/gu)]
      .every((pair) => ["service", "operation", "result", "dependency", "step", "outcome", "le"].includes(pair[1])
        && labels.test(pair[2]));
  });
  if (!filtered.some((line) => line.startsWith("molotalk_process_info{"))) throw new Error("Missing metrics service identity");
  writeFileSync(join(output, service + ".metrics"), filtered.join("\n") + "\n");
}
