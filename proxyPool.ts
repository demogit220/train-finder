type ProxyAddress = string;

export class ProxyPool {
  private proxies: ProxyAddress[] = [];
  private working: ProxyAddress[] = [];

  constructor(private sourceUrl: string) {}

  async load() {
    const res = await fetch(this.sourceUrl);
    const text = await res.text();

    this.proxies = text.split("\n").filter(Boolean);
    console.log(`Downloaded ${this.proxies.length} proxies`);
  }

  async validate(concurrency = 20) {
    const queue = [...this.proxies];
    const workers = [];

    for (let i = 0; i < concurrency; i++) {
      workers.push(this.worker(queue));
    }

    await Promise.all(workers);

    console.log(`Working proxies: ${this.working.length}`);
  }

  private async worker(queue: ProxyAddress[]) {
    while (queue.length) {
      const proxy = queue.pop()!;
      const ok = await this.testProxy(proxy);
      if (ok) this.working.push(proxy);
    }
  }

  private async testProxy(proxy: string) {
    try {
      const res = await fetch("https://api.ipify.org?format=json", {
        proxy: `http://${proxy}`,
        signal: AbortSignal.timeout(4000),
      } as any);

      return res.ok;
    } catch {
      return false;
    }
  }

  getRandom() {
    if (!this.working.length) throw new Error("No proxies");

    const index = Math.floor(Math.random() * this.working.length);
    return this.working[index];
  }
}