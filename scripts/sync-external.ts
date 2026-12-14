/** @format */

import path from "node:path";
import { promises as fs } from "node:fs";
import { compressAdobeRules, convertDirectoryToClash } from "./domainset.ts";

interface ExternalSource {
    name: string;
    url: string;
    minRules: number;
    derived?: (content: string) => { name: string; text: string; minRules: number; note?: string }[];
}

const SOURCES: ExternalSource[] = [
    {
        name: "adobe.conf",
        url: "https://a.dove.isdumb.one/pihole.txt",
        minRules: 1000,
        derived: (content) => {
            const { text, collapsedCount, totalRules } = compressAdobeRules(content);
            return [
                {
                    name: "adobe_trim.conf",
                    text,
                    minRules: 50,
                    note: `collapsed ${collapsedCount} *.adobestats.io entries → ${totalRules} rules`,
                },
            ];
        },
    },
    {
        name: "gfw.conf",
        url: "https://raw.githubusercontent.com/Loyalsoldier/surge-rules/refs/heads/release/gfw.txt",
        minRules: 1000,
    },
    {
        name: "direct_ip.conf",
        url: "https://raw.githubusercontent.com/misakaio/chnroutes2/refs/heads/master/chnroutes.txt",
        minRules: 1000,
    },
    {
        name: "telegram_ip.conf",
        url: "https://core.telegram.org/resources/cidr.txt",
        minRules: 5,
    },
];

function countNonCommentRules(content: string): number {
    return content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith("#")).length;
}

interface GeneratedFile {
    name: string;
    text: string;
    summary: string;
}

async function fetchSource(source: ExternalSource): Promise<GeneratedFile[]> {
    const res = await fetch(source.url, {
        headers: { "user-agent": "RulesetEX/2.0" },
        signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
        throw new Error(`${source.name}: HTTP ${res.status} from ${source.url}`);
    }

    const raw = (await res.text()).replace(/\r\n/g, "\n");
    const head = raw.slice(0, 512);
    if (/<html|<!doctype/i.test(head)) {
        throw new Error(`${source.name}: upstream returned HTML instead of a ruleset`);
    }

    const ruleCount = countNonCommentRules(raw);
    if (ruleCount < source.minRules) {
        throw new Error(`${source.name}: only ${ruleCount} rules (expected >= ${source.minRules})`);
    }

    const outputs: GeneratedFile[] = [
        { name: source.name, text: raw, summary: `${ruleCount} rules` },
    ];

    if (source.derived) {
        for (const extra of source.derived(raw)) {
            const extraCount = countNonCommentRules(extra.text);
            if (extraCount < extra.minRules) {
                throw new Error(`${extra.name}: only ${extraCount} rules (expected >= ${extra.minRules})`);
            }
            const summary = extra.note ? `${extraCount} rules (${extra.note})` : `${extraCount} rules`;
            outputs.push({ name: extra.name, text: extra.text, summary });
        }
    }

    return outputs;
}

async function main(): Promise<void> {
    const rootDir = process.cwd();
    const externalDir = path.join(rootDir, "Artifacts", "External");
    const clashDir = path.join(externalDir, "Clash");

    console.log("🌐 Downloading external rulesets…");
    // Fetch and validate all sources before writing anything to disk
    const downloaded = (await Promise.all(SOURCES.map(fetchSource))).flat();

    await fs.rm(externalDir, { recursive: true, force: true });
    await fs.mkdir(externalDir, { recursive: true });

    await Promise.all(
        downloaded.map(async ({ name, text, summary }) => {
            await fs.writeFile(path.join(externalDir, name), text, "utf8");
            console.log(`  ✔ ${name}: ${summary}`);
        })
    );

    const clashCount = await convertDirectoryToClash(externalDir, clashDir, ".conf");
    console.log(`✅ External rulesets synced (${clashCount} Clash files generated)`);
}

main().catch((err) => {
    console.error("❌ External ruleset sync failed:", err);
    process.exit(1);
});
