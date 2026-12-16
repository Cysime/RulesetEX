/** @format */

import path from "node:path";
import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";
import { convertDirectoryToSingbox } from "./singbox.ts";

/**
 * Convert a Surge DOMAIN-SET file into Clash domain-set format:
 * lines starting with `.` become `+.` while comments and exact domains stay intact.
 */
export function convertDomainsetToClash(content: string): string {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const converted = lines.map((line) => (line.startsWith(".") ? `+${line}` : line));
    return converted.join("\n");
}

/**
 * Compress a-dove-is-dumb Adobe telemetry list by collapsing all `adobestats.io`
 * and `*.adobestats.io` entries into a single Surge DOMAIN-SET suffix `.adobestats.io`
 * (which automatically becomes `+.adobestats.io` for Clash).
 */
export function compressAdobeRules(content: string): { text: string; collapsedCount: number; totalRules: number } {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const output: string[] = [];
    const seen = new Set<string>();
    let headerEnded = false;
    let adobestatsInserted = false;
    let collapsedCount = 0;

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) {
            continue;
        }
        if (line.startsWith("#")) {
            output.push(line);
            continue;
        }

        if (!headerEnded) {
            output.push("# Compressed by RulesetEX: collapsed *.adobestats.io into .adobestats.io");
            headerEnded = true;
        }

        const lower = line.toLowerCase();
        if (lower === "adobestats.io" || lower.endsWith(".adobestats.io")) {
            collapsedCount++;
            if (!adobestatsInserted) {
                output.push(".adobestats.io");
                seen.add(".adobestats.io");
                adobestatsInserted = true;
            }
            continue;
        }

        if (!seen.has(lower)) {
            seen.add(lower);
            output.push(line);
        }
    }

    return {
        text: `${output.join("\n")}\n`,
        collapsedCount,
        totalRules: seen.size,
    };
}

/** Recursively copy a directory tree */
export async function copyDir(src: string, dest: string): Promise<void> {
    await fs.mkdir(dest, { recursive: true });
    const entries = await fs.readdir(src, { withFileTypes: true });
    await Promise.all(
        entries.map(async (entry) => {
            if (entry.name === ".DS_Store") return;
            const srcPath = path.join(src, entry.name);
            const destPath = path.join(dest, entry.name);
            if (entry.isDirectory()) {
                await copyDir(srcPath, destPath);
            } else {
                await fs.copyFile(srcPath, destPath);
            }
        })
    );
}

/** Convert all files with `ext` directly inside `inputDir` into Clash format in `outputDir`. */
export async function convertDirectoryToClash(
    inputDir: string,
    outputDir: string,
    ext = ".conf"
): Promise<number> {
    await fs.rm(outputDir, { recursive: true, force: true });
    await fs.mkdir(outputDir, { recursive: true });

    const entries = await fs.readdir(inputDir, { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(ext));

    await Promise.all(
        files.map(async (entry) => {
            const content = await fs.readFile(path.join(inputDir, entry.name), "utf8");
            const converted = convertDomainsetToClash(content);
            await fs.writeFile(path.join(outputDir, entry.name), converted, "utf8");
        })
    );

    return files.length;
}

/**
 * Sync handwritten `Rulesets/` into `Artifacts/` (preserving `Artifacts/External/`)
 * and generate `Artifacts/Snippet/Domainset/Clash/*.conf`.
 */
export async function syncRulesetsToArtifacts(rootDir: string): Promise<void> {
    const rulesetsDir = path.join(rootDir, "Rulesets");
    const artifactsDir = path.join(rootDir, "Artifacts");

    await fs.mkdir(artifactsDir, { recursive: true });

    // Remove everything under Artifacts/ except External/ to prevent stale files
    const existing = await fs.readdir(artifactsDir, { withFileTypes: true });
    await Promise.all(
        existing
            .filter((entry) => entry.name !== "External")
            .map((entry) => fs.rm(path.join(artifactsDir, entry.name), { recursive: true, force: true }))
    );

    // Copy manual sources into Artifacts/
    await copyDir(rulesetsDir, artifactsDir);

    // Convert Snippet/Domainset/*.conf -> Snippet/Domainset/Clash/*.conf & Singbox/*.json
    const domainsetDir = path.join(artifactsDir, "Snippet", "Domainset");
    const clashDir = path.join(domainsetDir, "Clash");
    const domainsetSingboxDir = path.join(domainsetDir, "Singbox");
    const classicDir = path.join(artifactsDir, "Snippet", "Classic");
    const classicSingboxDir = path.join(classicDir, "Singbox");

    const [clashCount, sbDomainCount, sbClassicCount] = await Promise.all([
        convertDirectoryToClash(domainsetDir, clashDir, ".conf"),
        convertDirectoryToSingbox(domainsetDir, domainsetSingboxDir, "domainset", ".conf"),
        convertDirectoryToSingbox(classicDir, classicSingboxDir, "classic", ".conf"),
    ]);
    console.log(
        `🔁 Synced Rulesets/ → Artifacts/ (${clashCount} Clash domainsets, ${sbDomainCount + sbClassicCount} sing-box JSONs generated)`
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    syncRulesetsToArtifacts(process.cwd()).catch((err) => {
        console.error("❌ Failed to sync Rulesets:", err);
        process.exit(1);
    });
}
