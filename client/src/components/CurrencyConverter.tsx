import { ToolAbout } from "@/components/page/ToolAbout";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Failed, Field, PageHead, Still } from "@/components/page/PageParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { guessHomeCurrency } from "@/lib/homeCurrency";
import { apiRequest, apiRequestJson } from "@/lib/queryClient";
import "./tools.css";

const CURRENCIES = [
  { code: "USD", name: "US Dollar", symbol: "$" },
  { code: "EUR", name: "Euro", symbol: "€" },
  { code: "GBP", name: "British Pound", symbol: "£" },
  { code: "JPY", name: "Japanese Yen", symbol: "¥" },
  { code: "INR", name: "Indian Rupee", symbol: "₹" },
  { code: "CAD", name: "Canadian Dollar", symbol: "C$" },
  { code: "AUD", name: "Australian Dollar", symbol: "A$" },
  { code: "CHF", name: "Swiss Franc", symbol: "CHF" },
  { code: "CNY", name: "Chinese Yuan", symbol: "¥" },
  { code: "AED", name: "UAE Dirham", symbol: "AED " },
  { code: "SGD", name: "Singapore Dollar", symbol: "S$" },
  { code: "THB", name: "Thai Baht", symbol: "฿" },
  { code: "IDR", name: "Indonesian Rupiah", symbol: "Rp " },
  { code: "MYR", name: "Malaysian Ringgit", symbol: "RM " },
  { code: "LKR", name: "Sri Lankan Rupee", symbol: "Rs " },
  { code: "NPR", name: "Nepalese Rupee", symbol: "Rs " },
];

interface Rate {
  rate: number;
  disclaimer: string;
}

/** The rate's path as one line, drawn to fit whatever range it covered. */
function Trend({ data }: { data: Array<{ date: string; rate: number }> }) {
  const rates = data.map((d) => d.rate);
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  const y = (r: number) => (high === low ? 50 : 100 - ((r - low) / (high - low)) * 100);
  const day = (d: string) =>
    new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return (
    <div>
      <h2>Last 30 days</h2>
      <p className="mb-4 mt-2 text-muted-foreground">
        {low === high ? `Steady at ${low}` : `Between ${low} and ${high}`}
      </p>
      <svg className="trend" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline
          points={rates.map((r, i) => `${(i / (rates.length - 1)) * 100},${y(r)}`).join(" ")}
        />
      </svg>
      <p className="trend-ends">
        <span>{day(data[0].date)}</span>
        <span>{day(data[data.length - 1].date)}</span>
      </p>
    </div>
  );
}

function CurrencySelect({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <Field id={`currency-${id}`} label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={`currency-${id}`} data-testid={`select-${id}-currency`}>
          <SelectValue>{value}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {CURRENCIES.map((c) => (
            <SelectItem key={c.code} value={c.code}>
              {c.code}, {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function CurrencyConverter() {
  const [amount, setAmount] = useState("100");
  // Foreign money into the traveler's home currency (was always USD -> EUR).
  const [fromCurrency, setFromCurrency] = useState(() =>
    guessHomeCurrency() === "USD" ? "EUR" : "USD",
  );
  const [toCurrency, setToCurrency] = useState(guessHomeCurrency);
  // Kept apart from the amount, so checking a price never loses the budget.
  const [budget, setBudget] = useState("");

  const {
    data: historicalData = [],
    isError: historyFailed,
    refetch: loadHistory,
  } = useQuery<{ date: string; rate: number }[]>({
    queryKey: ["/api/v1/currency/history", fromCurrency, toCurrency],
    queryFn: () =>
      apiRequestJson(
        "GET",
        `/api/v1/currency/history?from=${fromCurrency}&to=${toCurrency}&days=30`,
      ),
    staleTime: 60 * 60 * 1000,
  });

  // One rate per pair of currencies; the sums are done here, so typing never
  // waits on the network. Offline it still runs, and uses the last rate saved.
  const {
    data: rate,
    isLoading,
    isError,
    refetch,
  } = useQuery<Rate>({
    queryKey: ["/api/v1/currency", fromCurrency, toCurrency],
    refetchOnMount: "always",
    refetchOnReconnect: "always",
    queryFn: async ({ queryKey }) => {
      const [, from, to] = queryKey as [string, string, string];
      const cacheKey = `currency_rate_${from}_${to}`;

      try {
        // Try to fetch fresh data
        const url = `/api/v1/currency?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
        const res = await apiRequest("GET", url);
        const data = await res.json();
        // A 5xx body ({ error }) used to be cached as rate: undefined and
        // shown as "1 USD = undefined INR"; treat it as a failed fetch.
        if (!res.ok || typeof data.rate !== "number") throw new Error(`currency ${res.status}`);

        // Cache the successful rate
        localStorage.setItem(
          cacheKey,
          JSON.stringify({
            rate: data.rate,
            timestamp: Date.now(),
          }),
        );

        return data;
      } catch (err) {
        // Fallback to cache if available
        const cached = localStorage.getItem(cacheKey);
        const saved = cached ? JSON.parse(cached) : null;
        const cachedRate = Number(saved?.rate ?? NaN);
        if (Number.isFinite(cachedRate)) {
          return {
            rate: cachedRate,
            disclaimer:
              "We couldn't get today's rate, so this uses the last rate we saved" +
              (saved.timestamp
                ? `, on ${new Date(saved.timestamp).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" })}.`
                : "."),
          };
        }

        throw err; // no rate beats an old one passed off as an estimate
      }
    },
  });

  const swapCurrencies = () => {
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  const symbol = CURRENCIES.find((c) => c.code === toCurrency)?.symbol ?? "";
  /** What a typed sum is worth, or null when there's nothing to convert. */
  const worth = (typed: string, decimals: number) => {
    const value = parseFloat(typed);
    if (!rate || !(value > 0)) return null;
    const sum = (value * rate.rate).toLocaleString(toCurrency === "INR" ? "en-IN" : "en-US", {
      maximumFractionDigits: decimals,
    });
    return `${symbol}${sum}`;
  };
  const answer = worth(amount, 2);
  const budgetWorth = worth(budget, 0);

  return (
    <div className="split" data-testid="currency-converter">
      <div className="split-stay grid gap-6">
        <div>
          <PageHead title="Currency" />
          <ToolAbout tool="currency" />
        </div>
        <Field id="currency-amount" label="Amount">
          <Input
            id="currency-amount"
            type="number"
            inputMode="decimal"
            min="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid="input-amount"
          />
        </Field>
        <div className="swap">
          <CurrencySelect id="from" label="From" value={fromCurrency} onChange={setFromCurrency} />
          <Button variant="outline" onClick={swapCurrencies} data-testid="button-swap-currencies">
            Swap
          </Button>
          <CurrencySelect id="to" label="To" value={toCurrency} onChange={setToCurrency} />
        </div>
      </div>

      <div className="grid content-start gap-10">
        {isLoading ? (
          <div data-testid="conversion-loading">
            <Still label="Getting the rate" />
          </div>
        ) : isError ? (
          <div role="alert" data-testid="conversion-failed">
            <p>We couldn't get today's rate, so there's nothing to show yet.</p>
            <Button variant="outline" className="mt-3" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : answer && rate ? (
          <div data-testid="conversion-result" aria-live="polite">
            <p className="answer">{answer}</p>
            <p className="mt-4 text-lg font-semibold">
              1 {fromCurrency} is {rate.rate} {toCurrency}
            </p>
            <p className="mt-1 text-muted-foreground">{rate.disclaimer}</p>
          </div>
        ) : (
          <p className="text-muted-foreground">Type an amount to see what it's worth.</p>
        )}
        <div className="max-w-md">
          <Field id="currency-budget" label={`Trip budget in ${fromCurrency}`}>
            <Input
              id="currency-budget"
              type="number"
              inputMode="decimal"
              min="0"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              data-testid="input-budget"
            />
          </Field>
          <p className="mt-2 text-lg" aria-live="polite" data-testid="budget-result">
            {budgetWorth ? (
              <>
                Your whole budget is <strong>{budgetWorth}</strong>
              </>
            ) : (
              <span className="text-base text-muted-foreground">
                Optional. See your whole budget at the same rate.
              </span>
            )}
          </p>
        </div>
        {/* With no rate either, one message is enough. */}
        {historyFailed && rate && <Failed what="The last 30 days" onRetry={loadHistory} />}
        {historicalData.length > 1 && <Trend data={historicalData} />}
      </div>
    </div>
  );
}
