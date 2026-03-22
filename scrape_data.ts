import * as cheerio from 'cheerio';

async function scrapeErailScheduleFast(trainNo: string): Promise<number[]> {
    console.log(`⚡ Scraping hidden SEO data for Train ${trainNo}...`);
    try {
        const response = await fetch(`https://erail.in/train-enquiry/${trainNo}`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'
            }
        });

        if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);
        const html = await response.text();
        const $ = cheerio.load(html);

        let targetText = "";

        $('script[type="application/ld+json"]').each((_, el) => {
            const scriptContent = $(el).html();
            if (scriptContent && scriptContent.includes('"@type": "TrainTrip"')) {
                try {
                    const jsonData = JSON.parse(scriptContent);
                    targetText = jsonData.description || "";
                } catch (e) { }
            }
        });

        const match = targetText.match(/runs\s+([A-Za-z\s]+),\s+has classes/i);

        if (match) {
            const daysStr = match[1].trim().toUpperCase(); // e.g., "W", "W SA", or "DAILY"

            if (daysStr === 'DAILY') {
                console.log(`✅ [Train ${trainNo}] True Schedule extracted instantly: DAILY`);
                return [0, 1, 2, 3, 4, 5, 6];
            }

            const dayMap: { [key: string]: number } = {
                'SU': 0, 'M': 1, 'TU': 2, 'W': 3, 'TH': 4, 'F': 5, 'SA': 6
            };

            const validDays: number[] = [];
            const parts = daysStr.split(' ');

            for (const p of parts) {
                if (dayMap[p] !== undefined) validDays.push(dayMap[p]);
            }

            if (validDays.length > 0) {
                console.log(`✅ [Train ${trainNo}] True Schedule extracted instantly:`, validDays);
                return validDays;
            }
        }
        console.warn(`⚠️ [Train ${trainNo}] Could not parse schedule. Allowing all days.`);
    } catch (error: any) {
        console.error(`❌ [Train ${trainNo}] Scraping failed: ${error.message}`);
    }

    return [0, 1, 2, 3, 4, 5, 6];
}



export { scrapeErailScheduleFast };