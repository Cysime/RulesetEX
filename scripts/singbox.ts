/** @format */

import path from "node:path";
import { promises as fs } from "node:fs";

export interface SingboxHeadlessRule {
    domain?: string[];
    domain_suffix?: string[];
    domain_keyword?: string[];
    domain_regex?: string[];
    ip_cidr?: string[];
    source_ip_cidr?: string[];
    port?: number[];
    port_range?: string[];
    source_port?: number[];
    source_port_range?: string[];
    process_name?: string[];
    process_path?: string[];
    network?: string[];
}

export interface SingboxRuleSet {
    version: 3;
    rules: SingboxHeadlessRule[];
}

function uniquePush(target: string[], seen: Set<string>, value: string): void {
    if (!seen.has(value)) {
        seen.add(value);
        target.push(value);
    }
}

function wildcardToRegex(pattern: string): string {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    return `^${escaped.replace(/\*/g, ".*").replace(/\?/g, ".")}$`;
}

function parsePortToken(
    raw: string,
    ports: number[],
    portSet: Set<number>,
    ranges: string[],
    rangeSet: Set<string>,
    context: string
): void {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        if (num < 0 || num > 65535) {
            throw new Error(`Invalid port number "${trimmed}" in ${context}`);
        }
        if (!portSet.has(num)) {
            portSet.add(num);
            ports.push(num);
        }
        return;
    }
    const rangeMatch = trimmed.match(/^(\d+)-(\d+)$/);
    if (rangeMatch) {
        const range = `${rangeMatch[1]}:${rangeMatch[2]}`;
        uniquePush(ranges, rangeSet, range);
        return;
    }
    throw new Error(`Unsupported port syntax "${trimmed}" in ${context}`);
}

/**
 * Convert a Surge DOMAIN-SET file into sing-box rule-set source JSON (version 3).
 * Lines starting with `.` become `domain_suffix` (without leading dot, matching apex + subdomains);
 * bare domains become exact `domain` entries.
 */
export function convertDomainsetToSingbox(content: string): SingboxRuleSet {
    const domain: string[] = [];
    const domainSuffix: string[] = [];
    const seenDomain = new Set<string>();
    const seenSuffix = new Set<string>();

    for (const rawLine of content.replace(/\r\n/g, "\n").split("\n")) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;

        if (line.startsWith(".")) {
            const suffix = line.slice(1).toLowerCase();
            if (suffix) uniquePush(domainSuffix, seenSuffix, suffix);
        } else {
            uniquePush(domain, seenDomain, line.toLowerCase());
        }
    }

    const rule: SingboxHeadlessRule = {};
    if (domain.length > 0) rule.domain = domain;
    if (domainSuffix.length > 0) rule.domain_suffix = domainSuffix;

    return {
        version: 3,
        rules: Object.keys(rule).length > 0 ? [rule] : [],
    };
}

/**
 * Convert a Surge/Clash classic rule-set file into sing-box rule-set source JSON (version 3).
 * Orthogonal matcher axes (domain*, ip_cidr, source_ip_cidr, port*, source_port*, process_name,
 * process_path, network) are emitted as separate rule objects so sing-box evaluates them with OR
 * semantics matching Surge/Clash rule-sets.
 */
export function convertClassicToSingbox(content: string, sourceName = "classic"): SingboxRuleSet {
    const domain: string[] = [];
    const domainSuffix: string[] = [];
    const domainKeyword: string[] = [];
    const domainRegex: string[] = [];
    const ipCidr: string[] = [];
    const sourceIpCidr: string[] = [];
    const port: number[] = [];
    const portRange: string[] = [];
    const sourcePort: number[] = [];
    const sourcePortRange: string[] = [];
    const processName: string[] = [];
    const processPath: string[] = [];
    const network: string[] = [];

    const seen = {
        domain: new Set<string>(),
        domainSuffix: new Set<string>(),
        domainKeyword: new Set<string>(),
        domainRegex: new Set<string>(),
        ipCidr: new Set<string>(),
        sourceIpCidr: new Set<string>(),
        port: new Set<number>(),
        portRange: new Set<string>(),
        sourcePort: new Set<number>(),
        sourcePortRange: new Set<string>(),
        processName: new Set<string>(),
        processPath: new Set<string>(),
        network: new Set<string>(),
    };

    const lines = content.replace(/\r\n/g, "\n").split("\n");
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.startsWith("#")) continue;

        const parts = line.split(",").map((part) => part.trim());
        const type = parts[0].toUpperCase();
        const value = parts[1];
        const ctx = `${sourceName}:${i + 1}`;
        if (!value) {
            throw new Error(`Missing rule value at ${ctx}: "${line}"`);
        }

        switch (type) {
            case "DOMAIN":
                uniquePush(domain, seen.domain, value.toLowerCase());
                break;
            case "DOMAIN-SUFFIX":
                uniquePush(domainSuffix, seen.domainSuffix, value.replace(/^\.+/, "").toLowerCase());
                break;
            case "DOMAIN-KEYWORD":
                uniquePush(domainKeyword, seen.domainKeyword, value.toLowerCase());
                break;
            case "DOMAIN-REGEX":
                uniquePush(domainRegex, seen.domainRegex, value);
                break;
            case "DOMAIN-WILDCARD":
                uniquePush(domainRegex, seen.domainRegex, wildcardToRegex(value.toLowerCase()));
                break;
            case "IP-CIDR":
            case "IP-CIDR6":
                uniquePush(ipCidr, seen.ipCidr, value);
                break;
            case "SRC-IP":
            case "SRC-IP-CIDR":
                uniquePush(sourceIpCidr, seen.sourceIpCidr, value);
                break;
            case "DEST-PORT":
            case "DST-PORT":
                parsePortToken(value, port, seen.port, portRange, seen.portRange, ctx);
                break;
            case "SRC-PORT":
                parsePortToken(value, sourcePort, seen.sourcePort, sourcePortRange, seen.sourcePortRange, ctx);
                break;
            case "PROCESS-NAME":
                uniquePush(processName, seen.processName, value);
                break;
            case "PROCESS-PATH":
                uniquePush(processPath, seen.processPath, value);
                break;
            case "PROTOCOL":
            case "NETWORK": {
                const proto = value.toLowerCase();
                if (proto !== "tcp" && proto !== "udp") {
                    throw new Error(`Unsupported network "${value}" at ${ctx}`);
                }
                uniquePush(network, seen.network, proto);
                break;
            }
            default:
                throw new Error(`Unsupported classic rule type "${type}" at ${ctx}: "${line}"`);
        }
    }

    const rules: SingboxHeadlessRule[] = [];

    const domainRule: SingboxHeadlessRule = {};
    if (domain.length > 0) domainRule.domain = domain;
    if (domainSuffix.length > 0) domainRule.domain_suffix = domainSuffix;
    if (domainKeyword.length > 0) domainRule.domain_keyword = domainKeyword;
    if (domainRegex.length > 0) domainRule.domain_regex = domainRegex;
    if (Object.keys(domainRule).length > 0) rules.push(domainRule);

    if (ipCidr.length > 0) rules.push({ ip_cidr: ipCidr });
    if (sourceIpCidr.length > 0) rules.push({ source_ip_cidr: sourceIpCidr });

    const portRule: SingboxHeadlessRule = {};
    if (port.length > 0) portRule.port = port;
    if (portRange.length > 0) portRule.port_range = portRange;
    if (Object.keys(portRule).length > 0) rules.push(portRule);

    const srcPortRule: SingboxHeadlessRule = {};
    if (sourcePort.length > 0) srcPortRule.source_port = sourcePort;
    if (sourcePortRange.length > 0) srcPortRule.source_port_range = sourcePortRange;
    if (Object.keys(srcPortRule).length > 0) rules.push(srcPortRule);

    if (processName.length > 0) rules.push({ process_name: processName });
    if (processPath.length > 0) rules.push({ process_path: processPath });
    if (network.length > 0) rules.push({ network });

    return {
        version: 3,
        rules,
    };
}

/** Convert all files with `ext` directly inside `inputDir` into sing-box JSON files in `outputDir`. */
export async function convertDirectoryToSingbox(
    inputDir: string,
    outputDir: string,
    mode: "domainset" | "classic",
    ext = ".conf"
): Promise<number> {
    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.mkdir(outputDir, { recursive: true });

    const entries = await fs.readdir(inputDir, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(ext));

    await Promise.all(
        files.map(async (entry) => {
            const content = await fs.readFile(path.join(inputDir, entry.name), "utf8");
            const ruleset =
                mode === "domainset"
                    ? convertDomainsetToSingbox(content)
                    : convertClassicToSingbox(content, entry.name);
            const outName = `${entry.name.slice(0, -ext.length)}.json`;
            await fs.writeFile(
                path.join(outputDir, outName),
                `${JSON.stringify(ruleset, null, 2)}\n`,
                "utf8"
            );
        })
    );

    return files.length;
}
