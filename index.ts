import { ProxyPool } from './proxyPool';
import { searchTrainBetweenStations, getAvailability, getTrainInfo } from 'irctc-connect';
import { scrapeErailScheduleFast } from './scrape_data';

enum SeatClass {
  Sleeper = "SL",
  ThirdAC = "3A",
  SecondAC = "2A",
  FirstAC = "1A",
  ThirdACEconomy = "3E",
  ChairCar = "CC",
  ExecutiveChairCar = "EC",
}

enum Quota {
  General = "GN",
  Tatkal = "TQ",
  PremiumTatkal = "PT",
  Ladies = "LD",
  SeniorCitizen = "SS",
}

interface TrainAvailability {
  quota: Quota;
  avail_date: string;
  train_no: string;
  train_name: string;
  searched_for_date: string;
  status: string;
  availabilityText: string;
  prediction: string;
  predictionPercentage: number;
  coachType: SeatClass;
  route: string;
}

interface TrainData {
  train_no: string;
  availInfo: TrainAvailability[];
}

interface IRCTCAvailabilityResponse {
  canBook: boolean;
  date: string;
  status: string;
  availabilityText: string;
  prediction: string;
  predictionPercentage: number;
}

interface IRCTCSearchResponse {
  success: boolean;
  data?: unknown[];
  error?: string;
  message?: string
}

const USE_PROXY = false;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const startStations: string[] = ["LTT", "CSTM", "KYN", "BDTS", "BCT", "PUNE", "DR", "BVI"]
const toStations: string[] = ["DNR", "PNBE", "GAYA", "HWH", "DDU", "PRYJ", "BSB", "BCY", "VGLJ"]
const all_trains: TrainData[] = []
const quota = Quota.General
const seatClass = SeatClass.ThirdAC
const sleepDurationMs = 1000;
const BASE_DATE = "10-04-2026";
const maxDateChecks = 7;
const maxRetries = 3;
const baseDelayMs = 500;
const rateLimitDelayMs = 60 * 1000;
const trainScheduleCache = new Map<string, number[]>();
const deadTrainCache = new Set<string>();
const originalFetch = globalThis.fetch;
let pool: ProxyPool;

if (USE_PROXY) {
  pool = new ProxyPool(
    "https://cdn.jsdelivr.net/gh/proxifly/free-proxy-list@main/proxies/countries/IN/data.txt"
  );

  await pool.load();
  await pool.validate();
}

globalThis.fetch = async (url: string | Request | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);

  headers.set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');
  headers.set('Referer', 'https://erail.in/');

  const fetchOptions: any = {
    ...init,
    headers,
    signal: AbortSignal.timeout(15000),
  };

  if (USE_PROXY) {
    const proxy = pool.getRandom();
    if (proxy) {
      fetchOptions.proxy = `http://${proxy}`;
      console.log(`Routing through proxy: ${proxy}`);
    }
  }

  return originalFetch(url, fetchOptions);
};

function getNextDate(startDateStr: string): string {
  const [dayStr, monthStr, yearStr] = startDateStr.split('-');

  if (!dayStr || !monthStr || !yearStr) {
    throw new Error('Invalid date format. Expected DD-MM-YYYY');
  }

  const start = new Date(
    parseInt(yearStr, 10),
    parseInt(monthStr, 10) - 1,
    parseInt(dayStr, 10)
  );

  start.setDate(start.getDate() + 1);
  const nextDay = String(start.getDate()).padStart(2, '0');
  const nextMonth = String(start.getMonth() + 1).padStart(2, '0');
  const nextYear = start.getFullYear();

  return `${nextDay}-${nextMonth}-${nextYear}`;
}

function parseRunningDays(runningDaysStr: string | undefined): number[] {
  if (!runningDaysStr) return [0, 1, 2, 3, 4, 5, 6];

  const validDays: number[] = [];

  if (runningDaysStr.length === 7) {
    if (runningDaysStr[0] === '1') validDays.push(0);
    if (runningDaysStr[1] === '1') validDays.push(1);
    if (runningDaysStr[2] === '1') validDays.push(2);
    if (runningDaysStr[3] === '1') validDays.push(3);
    if (runningDaysStr[4] === '1') validDays.push(4);
    if (runningDaysStr[5] === '1') validDays.push(5);
    if (runningDaysStr[6] === '1') validDays.push(6);
  }

  return validDays;
}

function getDayOfWeekIndex(dateStr: string): number {
  const [dayStr, monthStr, yearStr] = dateStr.split('-');

  if (!dayStr || !monthStr || !yearStr) {
    throw new Error('Invalid date format. Expected DD-MM-YYYY');
  }

  const date = new Date(
    parseInt(yearStr, 10),
    parseInt(monthStr, 10) - 1,
    parseInt(dayStr, 10)
  );

  return date.getDay();
}

/**
 * Standard Exponential Backoff and Retry mechanism.
 * @param fn The async function to execute.
 * @param maxRetries Maximum number of attempts before failing.
 * @param baseDelayMs Starting delay in milliseconds.
 * @param contextName A string to identify the function details in the console logs.
 */
async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  baseDelayMs: number = 500,
  contextName: string = fn.name || 'Anonymous Function'
): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      const result = await fn();

      if (result && typeof result === 'object' && 'success' in result && result.success === false && 'error' in result) {
        console.error(`[${contextName}] Error: ${result.error}`);

        if (result.error === "Too many requests") {
          await sleep(rateLimitDelayMs);
          attempt++;
          if (attempt >= maxRetries) {
            console.error(`[${contextName}] Failed after ${maxRetries} attempts: ${JSON.stringify(result)}`);
            return {} as T;
          }

          const delay = baseDelayMs * Math.pow(2, attempt - 1);
          console.error(`[${contextName}] Attempt ${attempt} failed due to rate limits. Retrying in ${delay}ms...`);
          await sleep(delay);
          continue;
        }
      }

      return result;
    } catch (error) {
      console.error(`[${contextName}] Caught unhandled exception:`, error);
      attempt++;
      if (attempt >= maxRetries) {
        console.error(`[${contextName}] Completely failed after ${maxRetries} proxy/network attempts.`);
        return {} as T;
      }

      const delay = baseDelayMs * Math.pow(2, attempt - 1);
      console.log(`[${contextName}] Retrying with a NEW PROXY in ${delay}ms...`);
      await sleep(delay);
    }
  }
  return {} as T;
}

async function saveProgress() {
  const allTicketOptions: TrainAvailability[] = all_trains.flatMap(train => train.availInfo);

  allTicketOptions.sort((a, b) => b.predictionPercentage - a.predictionPercentage);

  const filename = `train_availability_${quota}_${seatClass}_${sleepDurationMs}_with_retry.json`;
  await Bun.write(filename, JSON.stringify(allTicketOptions, null, 2));
  console.log(`💾 Progress saved to ${filename}`);
}

async function fetchAllTrainData() {
  for (const fs of startStations) {
    for (const es of toStations) {
      try {
        console.log(`Searching route: ${fs} -> ${es}`);
        const result = await withRetry(
          () => searchTrainBetweenStations(fs, es),
          maxRetries,
          baseDelayMs,
          `searchTrainBetweenStations(${fs}, ${es})`
        );

        if (!result?.data || !result.success) continue;

        for (const data of result.data as any[]) {
          if (deadTrainCache.has(data.train_no)) {
            console.log(`💀 [Train ${data.train_no}] On blacklist. Skipping all dates.`);
            continue;
          }

          try {
            let searchDate = BASE_DATE;
            let dateAttempts = 0;
            let apiStrikes = 0;
            let seatAvail: any;
            let validDays: number[] = [];
            // offsets: 0-Sun, 1-Mon, ..., 6-Sat
            if (trainScheduleCache.has(data.train_no)) {
              console.log(`[Train ${data.train_no}] Using cached schedule data.`);
              validDays = trainScheduleCache.get(data.train_no);
            } else {
              console.log(`[Train ${data.train_no}] Fetching schedule data for the first time.`);
              validDays = await scrapeErailScheduleFast(data.train_no);
              trainScheduleCache.set(data.train_no, validDays);
            }

            while (dateAttempts < maxDateChecks) {
              const targetDayIndex = getDayOfWeekIndex(searchDate);

              if (!validDays.includes(targetDayIndex)) {
                console.log(`[Train ${data.train_no}] Local check: Doesn't run on ${searchDate}. Skipping API request.`);
                searchDate = getNextDate(searchDate);
                dateAttempts++;
                continue;
              }

              seatAvail = await withRetry(
                () => getAvailability(data.train_no, fs, es, searchDate, seatClass, quota),
                maxRetries,
                baseDelayMs,
                `getAvailability(Train: ${data.train_no}, Date: ${searchDate})`
              );

              if (seatAvail && seatAvail.success === false && seatAvail.error === 'Sorry, this train is not available for booking for this date') {
                console.error(`[Train ${data.train_no}] Not available on ${searchDate}. Moving to next date...`);
                searchDate = getNextDate(searchDate);
                dateAttempts++;
                apiStrikes++
                await sleep(sleepDurationMs);
                if (apiStrikes > 1) {
                  deadTrainCache.add(data.train_no);
                  break
                }
                continue;
              }

              break;
            }

            if (seatAvail?.success && seatAvail.data?.availability) {
              const { availability } = seatAvail.data;
              let addedNewData = false

              availability.forEach((avail: IRCTCAvailabilityResponse) => {
                if (avail.canBook) {
                  addedNewData = true;
                  const info: TrainAvailability = {
                    quota,
                    avail_date: avail.date,
                    train_no: data.train_no,
                    train_name: data.train_name,
                    searched_for_date: searchDate,
                    status: avail.status,
                    availabilityText: avail.availabilityText,
                    prediction: avail.prediction,
                    predictionPercentage: avail.predictionPercentage,
                    coachType: seatClass,
                    route: `${fs}-${es}`
                  };

                  const existing = all_trains.find(t => t.train_no === data.train_no);
                  if (existing) {
                    existing.availInfo.push(info);
                  } else {
                    all_trains.push({ train_no: data.train_no, availInfo: [info] });
                  }
                }
              });
              if (addedNewData) {
                await saveProgress();
              }
            }

            await sleep(sleepDurationMs);

          } catch (availError) {
            console.error(`Failed to fetch availability for train ${data.train_no} starting from ${BASE_DATE} after retries`, availError);
          }
        }
      } catch (routeError) {
        console.error(`Failed to search trains between ${fs} and ${es} after retries`, routeError);
      }
    }
  }
}

fetchAllTrainData();