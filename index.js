import { ApifyClient } from 'apify-client';
import 'dotenv/config';

const token = process.env.APIFY_TOKEN;

if (!token) {
    console.error('Error: APIFY_TOKEN environment variable is not set.');
    console.error('Copy .env.example to .env and set your Apify API token.');
    process.exit(1);
}

const client = new ApifyClient({ token });

async function main() {
    console.log('Connecting to Apify...');

    const user = await client.user().get();
    console.log(`Connected successfully! Logged in as: ${user.username}`);

    const actorsList = await client.actors().list({ limit: 5 });
    console.log(`\nYour actors (up to 5):`);
    for (const actor of actorsList.items) {
        console.log(`  - ${actor.name} (${actor.id})`);
    }
}

main().catch((err) => {
    console.error('Failed to connect to Apify:', err.message);
    process.exit(1);
});
