import { useState, type FormEvent } from "react";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import { formatOther } from "@shared/expenseTotals";
import { notIncluded, tripMoney } from "@shared/tripMoney";
import { hasCities, placesOf, short } from "@shared/places";
import { useTripFx } from "@/hooks/useTripFx";
import type { Trip } from "@/types/api.types";
import { type IExpense } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Empty, Failed, Field } from "@/components/page/PageParts";
import { getCurrencySymbol } from "@/lib/currency";
import { normalizeCurrency } from "@shared/currency";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiRequest } from "@/lib/queryClient";
import { useQuery } from "@tanstack/react-query";
import { useTripStore } from "@/store";
import { Pencil } from "lucide-react";
import { MONEY_MAX } from "@shared/constants";
import { useToast } from "@/hooks/use-toast";

interface BudgetTrackerProps {
  trip: Trip;
  // View-only collaborators: the server refuses their edits, so hide the controls.
  canEdit?: boolean;
  /** Opens where fares between cities are typed. */
  onFares?: () => void;
}

const CATEGORIES = ["Accommodation", "Food", "Transport", "Activities", "Shopping", "Other"];

export function BudgetTracker({ trip, canEdit = true, onFares }: BudgetTrackerProps) {
  const { toast } = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newExpense, setNewExpense] = useState<Partial<IExpense>>({
    amount: 0,
    currency: normalizeCurrency(trip.currency),
    category: "Food",
    description: "",
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editExpense, setEditExpense] = useState<Partial<IExpense>>({});

  const expenses = trip.expenses || [];

  const {
    data: forecast,
    isError: paceFailed,
    refetch: loadPace,
  } = useQuery<any>({
    queryKey: [`/api/v1/trips/${trip.id}/budget-forecast`],
    enabled: !!trip.id,
  });

  const fx = useTripFx(trip.destination, trip.currency);
  // Expenses in the trip's other currency count at today's rate; the rest are listed.
  const spending = tripMoney(trip, fx.rates);
  const { budget, transit, byCategory, missing, left } = spending;
  const { paid, estimated } = spending;
  const totalSpent = spending.total;
  const remaining = budget - totalSpent;
  // Estimates were once called "Spent", which read as money already gone.
  const kindOf = (spent: number, guess: number) =>
    spent > 0 && guess > 0 ? "spent and estimated" : spent > 0 ? "spent" : "estimated";

  // One bar per category. Stay and food keep their row when there's no figure for them.
  const unpriced: Record<string, boolean> = {
    Accommodation: missing.includes("hotel"),
    Food: missing.includes("food"),
  };
  const chartData = CATEGORIES.map((name) => ({ name, value: byCategory[name] })).filter(
    (d) => d.value > 0 || unpriced[d.name],
  );
  if (transit > 0) chartData.push({ name: "Getting there and back", value: transit });
  if (spending.buffer) chartData.push({ name: "10% buffer", value: spending.buffer });

  // Travelers who log their real tickets don't want the estimate counted too.
  const removeTransit = async () => {
    const res = await apiRequest("PUT", `/api/v1/trips/${trip.id}`, { transitEstimate: 0 });
    if (!res.ok) {
      toast({
        title: "Couldn't remove the estimate",
        description: "Please try again.",
        variant: "destructive",
      });
      return;
    }
    useTripStore.getState().fetchTrip(trip.id!);
  };

  const reload = () => {
    useTripStore.getState().fetchTrip(trip.id!);
    loadPace();
  };

  const handleAdd = async () => {
    if (!newExpense.amount || !newExpense.description) {
      toast({
        title: "Add the amount and what it was",
        description: "Both are needed to save an expense.",
        variant: "destructive",
      });
      return;
    }
    if (!(newExpense.amount > 0 && newExpense.amount <= MONEY_MAX)) {
      toast({
        title: "Check the amount",
        description: newExpense.amount > 0 ? "It's too big." : "It has to be more than zero.",
        variant: "destructive",
      });
      return;
    }

    if (saving) return;
    setSaving(true);
    try {
      // apiRequest() never throws on a non-2xx response, so the server's
      // 400 on an invalid amount was previously read as success — the
      // form closed and reset as if the expense had saved, with nothing
      // actually written and no error shown.
      const res = await apiRequest("POST", `/api/v1/trips/${trip.id}/expenses`, {
        ...newExpense,
        date: new Date(),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to add expense (${res.status})`);
      }
      reload();
      setIsAdding(false);
      setNewExpense({
        amount: 0,
        currency: normalizeCurrency(trip.currency),
        category: "Food",
        description: "",
      });
    } catch (error) {
      toast({
        title: "That expense didn't save",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (expense: IExpense) => {
    setIsAdding(false);
    setEditingId(expense.id);
    setEditExpense({
      amount: expense.amount,
      currency: expense.currency,
      category: expense.category,
      description: expense.description,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditExpense({});
  };

  const handleSaveEdit = async () => {
    if (!editingId) return;
    if (!editExpense.amount || !editExpense.description) return;
    if (!(editExpense.amount > 0 && editExpense.amount <= MONEY_MAX)) {
      toast({
        title: "Check the amount",
        description: editExpense.amount > 0 ? "It's too big." : "It has to be more than zero.",
        variant: "destructive",
      });
      return;
    }

    if (saving) return;
    setSaving(true);
    try {
      const res = await apiRequest(
        "PUT",
        `/api/v1/trips/${trip.id}/expenses/${editingId}`,
        editExpense,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to update expense (${res.status})`);
      }
      reload();
      cancelEdit();
    } catch (error) {
      toast({
        title: "That change didn't save",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await apiRequest("DELETE", `/api/v1/trips/${trip.id}/expenses/${id}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to delete expense (${res.status})`);
      }
      reload();
    } catch (error) {
      toast({
        title: "We couldn't delete that",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const over = budget > 0 && remaining < 0;
  const share = (n: number) => (totalSpent > 0 ? (n / totalSpent) * 100 : 0);
  const percent = (n: number) => (n > 0 && share(n) < 1 ? "under 1%" : `${Math.round(share(n))}%`);

  /** Whether a row is money gone, an estimate, or how much of each. */
  const split = (name: string, value: number) => {
    const spent = spending.paidBy[name] ?? 0;
    return spent > 0 && value - spent > 0.5
      ? `${fx.main(spent)} spent, ${fx.main(value - spent)} estimated`
      : spent > 0
        ? "Spent"
        : "Estimated";
  };

  return (
    <div className="grid gap-10">
      <section aria-label="Budget">
        <h2 className="h-tall">
          {budget === 0
            ? `${fx.main(totalSpent)} ${kindOf(paid, estimated)}`
            : left === null
              ? `${fx.main(budget)} budget`
              : `${fx.main(remaining)} ${over ? "over budget" : "left"}`}
        </h2>
        {fx.rate > 0 && (
          <p className="text-lg" data-testid="budget-both">
            {fx.beside(budget === 0 ? totalSpent : left === null ? budget : remaining)}
          </p>
        )}
        {budget > 0 && left !== null && (
          <div className="meter my-4" aria-hidden="true">
            <span style={{ width: `${Math.min((totalSpent / budget) * 100, 100)}%` }} />
          </div>
        )}
        {totalSpent > 0 && (
          <p className="mt-2" data-testid="counted-for">
            {spending.people > 1
              ? `The total is ${fx.main(totalSpent)} for ${spending.people} people. Meals, tickets and activities are counted for each person, hotel and travel once.`
              : `The total is ${fx.main(totalSpent)} for 1 person.`}
          </p>
        )}
        <dl className="facts" data-testid="budget-split">
          <div>
            <dt>Estimated, not paid yet</dt>
            <dd>{fx.both(estimated)}</dd>
          </div>
          <div>
            <dt>Spent</dt>
            <dd>{fx.both(paid)}</dd>
          </div>
        </dl>
        {budget === 0 ? (
          <p className="mt-2">Set a budget to see what's left.</p>
        ) : (
          left !== null && (
            <p className="mt-2">
              Together that's {fx.both(totalSpent)} of {fx.both(budget)}.
            </p>
          )
        )}
        {notIncluded(spending) && (
          <p className="mt-2 font-semibold" data-testid="not-included">
            {notIncluded(spending)}, so this isn't the whole cost of the trip.
          </p>
        )}
        {spending.missingFares.length > 0 && (
          <div className="mt-2" data-testid="missing-fares">
            <p>
              No fare yet:{" "}
              {spending.missingFares.map((l) => `${short(l.from)} to ${short(l.to)}`).join(", ")}.
            </p>
            {canEdit && onFares && (
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={onFares}
                data-testid="button-add-fares"
              >
                Add the fares
              </Button>
            )}
          </div>
        )}
        {canEdit &&
          (missing.length > 0 ||
            spending.someMeals ||
            spending.own.hotel !== undefined ||
            spending.own.food !== undefined) && (
            <OwnFigures trip={trip} own={spending.own} symbol={getCurrencySymbol(fx.own)} />
          )}
        {fx.line && (
          <p className="mt-2 text-muted-foreground" data-testid="budget-rate">
            {fx.line}
          </p>
        )}
        {fx.failed && (
          <p className="mt-2 text-muted-foreground" role="status">
            Today's {fx.other} rate didn't load, so amounts show in {fx.own} only.
          </p>
        )}
        {spending.planned && (
          <p className="mt-2 text-muted-foreground">
            Stay, food and local transport are estimates. Once you've paid more than the estimate,
            we count what you paid.
          </p>
        )}
        {Object.keys(spending.other).length > 0 && (
          <p className="mt-2 text-muted-foreground" data-testid="other-currency-expenses">
            Not counted: {formatOther(spending.other)} in other currencies.
          </p>
        )}
        {transit > 0 && (
          <div
            className="mt-2 flex flex-wrap items-center justify-between gap-x-4 text-muted-foreground"
            data-testid="transit-estimate"
          >
            <p>
              Includes about {fx.both(transit)} to get from {trip.origin} to {trip.destination} and
              back{hasCities(trip) && ` from ${short(placesOf(trip).at(-1)!.name)}`}, a rough
              estimate.
            </p>
            {canEdit && (
              <button
                type="button"
                onClick={removeTransit}
                className="link"
                data-testid="button-remove-transit"
              >
                Remove
              </button>
            )}
          </div>
        )}
      </section>

      {paceFailed && !forecast && (
        <Failed what="The check on how fast you're spending" onRetry={loadPace} />
      )}

      {forecast?.burnRate > 1 && (
        <section className="border-y-4 border-foreground py-4">
          <h3>Spending {Math.round((forecast.burnRate - 1) * 100)}% faster than planned</h3>
          <p className="mt-1 text-muted-foreground">
            {forecast.alerts?.[0] || "Look over what's still planned before the next big spend."}
          </p>
        </section>
      )}

      {chartData.length > 0 && (
        <section>
          <h3>Where it goes</h3>
          {totalSpent > 0 && (
            <p className="mt-1 text-muted-foreground">
              Each bar is a share of the {fx.both(totalSpent)} {kindOf(paid, estimated)}.
            </p>
          )}
          <dl className="mt-3 grid gap-4">
            {chartData.map((d) => (
              <div key={d.name} data-testid={`spend-${d.name}`}>
                <div className="flex items-baseline justify-between gap-4">
                  <dt>{d.name}</dt>
                  <dd className="text-right">
                    {d.value > 0 ? (
                      <>
                        <span className="num text-2xl">{fx.main(d.value)}</span>
                        <small className="block text-muted-foreground">
                          {[fx.beside(d.value), percent(d.value)].filter(Boolean).join(", ")}
                        </small>
                        <small className="block">{split(d.name, d.value)}</small>
                      </>
                    ) : (
                      <span className="font-semibold">Not included</span>
                    )}
                  </dd>
                </div>
                {d.value > 0 && (
                  <div className="meter mt-1.5" aria-hidden="true">
                    <span style={{ width: `${Math.min(share(d.value), 100)}%` }} />
                  </div>
                )}
                {(unpriced[d.name] || (d.name === "Food" && spending.someMeals)) && (
                  <dd className="mt-1 text-muted-foreground">
                    {d.value > 0
                      ? "Only some meals are counted. The rest have no price yet."
                      : d.name === "Food"
                        ? "We don't have meal prices for this trip."
                        : "We don't have room prices for this trip."}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </section>
      )}

      {forecast?.pivots?.length > 0 && (
        <section>
          <h3>Ways to bring it down</h3>
          <ul className="rows mt-2">
            {forecast.pivots.map((pivot: string, i: number) => (
              <li key={i} className="py-3">
                {pivot}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="h-tall">Expenses</h2>
          {canEdit && !isAdding && expenses.length > 0 && (
            <Button
              variant="outline"
              onClick={() => setIsAdding(true)}
              data-testid="button-add-expense"
            >
              Add an expense
            </Button>
          )}
        </div>
        {canEdit && isAdding && (
          <ExpenseFields
            id="expense"
            value={newExpense}
            fx={fx}
            onChange={setNewExpense}
            saving={saving}
            onSave={handleAdd}
            onCancel={() => setIsAdding(false)}
          />
        )}
        {expenses.length === 0 && !isAdding && (
          <Empty
            trail
            title="Nothing spent yet"
            testId="budget-empty"
            action={
              canEdit && <Button onClick={() => setIsAdding(true)}>Add what you've paid</Button>
            }
          >
            {canEdit
              ? "Log a ticket, a room or a meal and it counts against your budget."
              : "Expenses show up here once someone logs one."}
          </Empty>
        )}
        <ul className="rows mt-2">
          {expenses.map((expense) =>
            editingId === expense.id ? (
              <li key={expense.id}>
                <ExpenseFields
                  id="expense-edit"
                  value={editExpense}
                  fx={fx}
                  onChange={setEditExpense}
                  saving={saving}
                  onSave={handleSaveEdit}
                  onCancel={cancelEdit}
                />
              </li>
            ) : (
              <li key={expense.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <div className="min-w-[9rem] flex-1">
                  <h4 className="break-words">{expense.description}</h4>
                  <p className="text-muted-foreground">
                    {expense.category}
                    {expense.date &&
                      `, ${new Date(expense.date).toLocaleDateString("en-IN", { day: "numeric", month: "long" })}`}
                  </p>
                </div>
                <span className="text-right">
                  <span className="num text-3xl">
                    {fx.main(Number(expense.amount), normalizeCurrency(expense.currency, fx.own))}
                  </span>
                  {fx.rate > 0 && (
                    <small className="block text-muted-foreground">
                      {fx.beside(
                        Number(expense.amount),
                        normalizeCurrency(expense.currency, fx.own),
                      )}
                    </small>
                  )}
                </span>
                {canEdit && (
                  <div className="flex">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => startEdit(expense)}
                      aria-label={`Edit ${expense.description}`}
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <ConfirmDeleteButton
                      onConfirm={() => handleDelete(expense.id)}
                      label={`Delete ${expense.description}`}
                      testId={`button-delete-expense-${expense.id}`}
                    />
                  </div>
                )}
              </li>
            ),
          )}
        </ul>
      </section>
    </div>
  );
}

interface OwnFiguresProps {
  trip: Trip;
  own: { hotel?: number; food?: number };
  symbol: string;
}

/** Hotel and food for the whole trip, when we have no prices to estimate from. */
function OwnFigures({ trip, own, symbol }: OwnFiguresProps) {
  const { toast } = useToast();
  const has = own.hotel !== undefined || own.food !== undefined;
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const costBreakdown: Record<string, unknown> = { ...(trip as any).costBreakdown };
    for (const key of ["ownHotel", "ownFood"]) {
      const typed = String(form.get(key) ?? "").trim();
      if (typed) costBreakdown[key] = Number(typed);
      else delete costBreakdown[key];
    }
    setSaving(true);
    try {
      const res = await apiRequest("PUT", `/api/v1/trips/${trip.id}`, { costBreakdown });
      if (!res.ok) throw new Error();
      await useTripStore.getState().fetchTrip(trip.id!);
      setOpen(false);
    } catch {
      toast({
        title: "Those figures didn't save",
        description: "Check your connection and try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };
  if (!open)
    return (
      <Button
        variant="outline"
        className="mt-3"
        onClick={() => setOpen(true)}
        data-testid="button-own-figures"
      >
        {has ? "Change your hotel and food figures" : "Add your own figures"}
      </Button>
    );
  return (
    <form className="mt-3 grid gap-4" onSubmit={save} data-testid="own-figures">
      <p>For everyone, for the whole trip. Put 0 if it's free, or leave it empty.</p>
      <div className="trip-form-pair">
        {(["Hotel", "Food"] as const).map((name) => (
          <Field key={name} id={`own-${name}`} label={`${name} (${symbol})`}>
            <Input
              id={`own-${name}`}
              name={`own${name}`}
              type="number"
              inputMode="decimal"
              min="0"
              max="1000000000"
              step="any"
              defaultValue={own[name === "Hotel" ? "hotel" : "food"]}
            />
          </Field>
        ))}
      </div>
      <div className="flex gap-3">
        <Button type="submit" variant="secondary" disabled={saving}>
          {saving ? "Saving" : "Save figures"}
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

interface ExpenseFieldsProps {
  id: string;
  value: Partial<IExpense>;
  fx: ReturnType<typeof useTripFx>;
  onChange: (next: Partial<IExpense>) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}

function ExpenseFields({ id, value, fx, saving, onChange, onSave, onCancel }: ExpenseFieldsProps) {
  const currency = normalizeCurrency(value.currency, fx.own);
  const choices = [...new Set([fx.own, fx.other, currency])].filter(Boolean);
  return (
    <form
      className="grid gap-4 py-5"
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
    >
      <Field id={`${id}-description`} label="What was it?">
        <Input
          id={`${id}-description`}
          autoFocus
          value={value.description}
          onChange={(e) => onChange({ ...value, description: e.target.value })}
          placeholder="Lunch, taxi, tickets"
        />
      </Field>
      {choices.length > 1 && (
        <fieldset>
          <legend className="mb-2 font-semibold">Paid in</legend>
          <div className="flex flex-wrap gap-2">
            {choices.map((c) => (
              <button
                key={c}
                type="button"
                className="btn"
                aria-pressed={c === currency}
                onClick={() => onChange({ ...value, currency: c })}
                data-testid={`${id}-in-${c}`}
              >
                {getCurrencySymbol(c) === c ? c : `${getCurrencySymbol(c)} ${c}`}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="trip-form-pair">
        <Field id={`${id}-amount`} label={`Amount (${getCurrencySymbol(currency)})`}>
          <Input
            id={`${id}-amount`}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={value.amount || ""}
            onChange={(e) => onChange({ ...value, amount: Number(e.target.value) })}
          />
          {Number(value.amount) > 0 && fx.also(Number(value.amount), currency) && (
            <small className="mt-1 block text-muted-foreground" aria-live="polite">
              {fx.also(Number(value.amount), currency)}
            </small>
          )}
        </Field>
        <Field id={`${id}-category`} label="Category">
          <Select
            value={value.category}
            onValueChange={(category: any) => onChange({ ...value, category })}
          >
            <SelectTrigger id={`${id}-category`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CATEGORIES.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="flex gap-3">
        <Button type="submit" variant="secondary" disabled={saving}>
          Save expense
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
