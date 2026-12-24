import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Field, PageHead, Still } from "@/components/page/PageParts";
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
import { apiRequest } from "@/lib/queryClient";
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
];

interface ConversionResult {
  rate: number;
  convertedAmount: number;
  currencyName: string;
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

  const { data: historicalData = [] } = useQuery<{ date: string; rate: number }[]>({
    queryKey: ["/api/v1/currency/history", fromCurrency, toCurrency],
    queryFn: async () => {
      try {
        const r = await fetch(
          `/api/v1/currency/history?from=${fromCurrency}&to=${toCurrency}&days=30`,
        );
        if (!r.ok) return [];
        return r.json();
      } catch {
        return [];
      }
    },
    staleTime: 60 * 60 * 1000,
  });

  const { data: conversion, isLoading } = useQuery<ConversionResult>({
    queryKey: ["/api/v1/currency", fromCurrency, toCurrency, amount],
    // Converts as you type; an empty or negative amount asks for nothing.
    enabled: !!amount && parseFloat(amount) > 0 && !!fromCurrency && !!toCurrency,
    queryFn: async ({ queryKey }) => {
      const [, from, to, amt] = queryKey as [string, string, string, string];
      const cacheKey = `currency_rate_${from}_${to}`;

      try {
        // Try to fetch fresh data
        const url = `/api/v1/currency?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&amount=${encodeURIComponent(amt)}`;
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
        const cachedRate = cached ? Number(JSON.parse(cached).rate) : NaN;
        if (Number.isFinite(cachedRate)) {
          const amtNum = parseFloat(amt) || 0;
          return {
            rate: cachedRate,
            convertedAmount: Math.round(amtNum * cachedRate * 100) / 100,
            currencyName: to,
            disclaimer: "You're offline, so this uses the last rate we saved.",
          };
        }

        // Hard fallback if no cache
        const baseRates: Record<string, number> = {
          USD: 1,
          EUR: 0.92,
          GBP: 0.79,
          JPY: 155,
          INR: 83,
          CAD: 1.36,
          AUD: 1.52,
          CHF: 0.9,
          CNY: 7.2,
        };
        const fromRate = baseRates[from] ?? 1;
        const toRate = baseRates[to] ?? 1;
        const rate = Math.round((toRate / fromRate) * 10000) / 10000;
        const amtNum = parseFloat(amt) || 0;
        return {
          rate,
          convertedAmount: Math.round(amtNum * rate * 100) / 100,
          currencyName: to,
          disclaimer: "We couldn't get today's rate. This is a rough estimate.",
        } as ConversionResult;
      }
    },
  });

  const swapCurrencies = () => {
    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  const symbol = CURRENCIES.find((c) => c.code === toCurrency)?.symbol ?? "";

  return (
    <div className="split" data-testid="currency-converter">
      <div className="split-stay grid gap-6">
        <PageHead title="Currency">What a price is in your own money.</PageHead>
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
        ) : conversion ? (
          <div data-testid="conversion-result" aria-live="polite">
            <p className="answer">
              {symbol}
              {(conversion.convertedAmount ?? 0).toLocaleString(
                toCurrency === "INR" ? "en-IN" : "en-US",
              )}
            </p>
            <p className="mt-4 text-lg font-semibold">
              1 {fromCurrency} is {conversion.rate} {toCurrency}
            </p>
            <p className="mt-1 text-muted-foreground">{conversion.disclaimer}</p>
          </div>
        ) : (
          <p className="text-muted-foreground">Type an amount to see what it's worth.</p>
        )}
        {historicalData.length > 1 && <Trend data={historicalData} />}
      </div>
    </div>
  );
}
