/**
 * Merchandising Display Lead Scraper
 *
 * Uses the Apify Google Maps Scraper actor to find businesses that
 * commonly purchase in-store merchandising displays (paint racks,
 * parts cabinets, tire displays, POP fixtures, etc.).
 *
 * Results are saved to leads.csv
 *
 * Usage:
 *   node scraper.js [--locations "City, ST;City2, ST2"] [--limit 20] [--dry-run]
 */

import { ApifyClient } from 'apify-client';
import { createWriteStream } from 'fs';
import { CATEGORIES, LOCATIONS } from './categories.js';
import 'dotenv/config';

// ─── Config ──────────────────────────────────────────────────────────────────

const ACTOR_ID = 'apify/google-maps-scraper';

// Max results per individual search (category + location pair).
// Google Maps caps at ~120 organic results; keep low to stay within Apify limits.
const MAX_PER_SEARCH = parseInt(process.env.MAX_PER_SEARCH || '20', 10);

// Maximum concurrent actor runs at once.
const CONCURRENCY = parseInt(process.env.CONCURRENCY || '3', 10);

// Parse CLI flags
const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');

const locationFlag = args.find((a) => a.startsWith('--locations='))?.split('=')[1];
const activeLocations = locationFlag ? locationFlag.split(';') : LOCATIONS;

const limitFlag = args.find((a) => a.startsWith('--limit='))?.split('=')[1];
const MAX_PER_SEARCH_FINAL = limitFlag ? parseInt(limitFlag, 10) : MAX_PER_SEARCH;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function buildSearchTerms() {
    const terms = [];
    for (const location of activeLocations) {
        for (const category of CATEGORIES) {
            terms.push(`${category} near ${location}`);
        }
    }
    return terms;
}

function csvEscape(val) {
    if (val == null) return '';
    const str = String(val).replace(/"/g, '""');
    return str.includes(',') || str.includes('"') || str.includes('\n') ? `"${str}"` : str;
}

function formatRow(place) {
    return [
        place.title,
        place.categoryName,
        place.address,
        place.city,
        place.state,
        place.postalCode,
        place.countryCode,
        place.phone,
        place.website,
        place.totalScore,
        place.reviewsCount,
        place.url,
    ]
        .map(csvEscape)
        .join(',');
}

const CSV_HEADER =
    'Business Name,Category,Address,City,State,Zip,Country,Phone,Website,Rating,Review Count,Google Maps URL';

// ─── Deduplication ───────────────────────────────────────────────────────────

const seen = new Set();

function isDuplicate(place) {
    const key = `${place.title}|${place.address}`;
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
}

// ─── Runner ──────────────────────────────────────────────────────────────────

async function runBatch(client, searches) {
    const input = {
        searchStringsArray: searches,
        maxCrawledPlacesPerSearch: MAX_PER_SEARCH_FINAL,
        language: 'en',
        countryCode: 'US',
        maxImages: 0,
        maxReviews: 0,
        scrapeDirectories: false,
        scrapeImageAuthors: false,
    };

    if (DRY_RUN) {
        console.log('[dry-run] Would run actor with input:', JSON.stringify(input, null, 2));
        return [];
    }

    const run = await client.actor(ACTOR_ID).call(input, {
        memory: 4096,
        timeout: 600,
    });

    const { items } = await client.dataset(run.defaultDatasetId).listItems({ clean: true });
    return items;
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
    const token = process.env.APIFY_TOKEN;
    if (!token) {
        console.error('APIFY_TOKEN not set. Copy .env.example to .env and add your token.');
        process.exit(1);
    }

    const client = new ApifyClient({ token });

    const allSearches = buildSearchTerms();
    console.log(
        `\nBuilt ${allSearches.length} search terms (${CATEGORIES.length} categories × ${activeLocations.length} locations).`
    );
    console.log(`Max results per search: ${MAX_PER_SEARCH_FINAL}`);
    console.log(`Actor: ${ACTOR_ID}\n`);

    if (DRY_RUN) {
        console.log('[dry-run] Sample searches:');
        allSearches.slice(0, 5).forEach((s) => console.log(' -', s));
        console.log('...\n[dry-run] Exiting without running actor.\n');
        return;
    }

    // Split searches into batches so we don't pass thousands of terms at once.
    const BATCH_SIZE = 50;
    const batches = [];
    for (let i = 0; i < allSearches.length; i += BATCH_SIZE) {
        batches.push(allSearches.slice(i, i + BATCH_SIZE));
    }

    console.log(`Running ${batches.length} batch(es) with concurrency ${CONCURRENCY}...\n`);

    // Set up CSV output file
    const outFile = 'leads.csv';
    const stream = createWriteStream(outFile, { flags: 'w' });
    stream.write(CSV_HEADER + '\n');

    let totalLeads = 0;
    let batchIndex = 0;

    // Process batches with limited concurrency
    while (batchIndex < batches.length) {
        const chunk = batches.slice(batchIndex, batchIndex + CONCURRENCY);
        batchIndex += CONCURRENCY;

        const results = await Promise.all(
            chunk.map((searches, i) => {
                console.log(
                    `  Starting batch ${batchIndex - CONCURRENCY + i + 1}/${batches.length} (${searches.length} searches)...`
                );
                return runBatch(client, searches).catch((err) => {
                    console.error(`  Batch error: ${err.message}`);
                    return [];
                });
            })
        );

        for (const items of results) {
            for (const place of items) {
                if (isDuplicate(place)) continue;
                stream.write(formatRow(place) + '\n');
                totalLeads++;
            }
        }

        console.log(`  Progress: ${totalLeads} unique leads so far...\n`);
    }

    stream.end();
    console.log(`\nDone! ${totalLeads} unique leads saved to ${outFile}`);
}

main().catch((err) => {
    console.error('Fatal error:', err.message);
    process.exit(1);
});
