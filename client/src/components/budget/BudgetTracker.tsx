import { plannedSpending } from "@shared/tripCost";
import { useState } from "react";
import { ConfirmDeleteButton } from "@/components/ConfirmDeleteButton";
import { splitByCurrency, formatOther } from "@/lib/expenseTotals";
import type { Trip } from "@/types/api.types";
import { type IExpense } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/page/PageParts";
import { getCurrencySymbol } from "@/lib/currency";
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
import { useToast } from "@/hooks/use-toast";

interface BudgetTrackerProps {
  trip: Trip;
  // View-only collaborators: the server refuses their edits, so hide the controls.
  canEdit?: boolean;
}

const CATEGORIES = ["Accommodation", "Food", "Transport", "Activities", "Shopping", "Other"];

export function BudgetTracker({ trip, canEdit = true }: BudgetTrackerProps) {
  const { toast } = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const [newExpense, setNewExpense] = useState<Partial<IExpense>>({
    amount: 0,
    currency: trip.currency || "INR",
    category: "Food",
    description: "",
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editExpense, setEditExpense] = useState<Partial<IExpense>>({});

  const expenses = trip.expenses || [];

  const { data: forecast } = useQuery<any>({
    queryKey: [`/api/v1/trips/${trip.id}/budget-forecast`],
    enabled: !!trip.id,
  });

  // Calculate itinerary costs — the Add Activity form shows "Est. Cost"
  // and "Entry Fee" as two separate, always-visible fields with no
  // indication one doesn't count toward the trip total; only summing
  // `cost` silently dropped whatever a user entered under Entry Fee.
  let itineraryCost = 0;
  if (Array.isArray(trip.itinerary)) {
    trip.itinerary.forEach((day: any) => {
      if (Array.isArray(day.activities)) {
        day.activities.forEach((act: any) => {
          itineraryCost += (Number(act.cost) || 0) + (Number(act.entryFee) || 0);
        });
      }
    });
  }

  // Only expenses in the trip's currency are added up; others are listed below the total.
  const { inTripCurrency: manualSpent, other: otherCurrencies } = splitByCurrency(
    expenses,
    trip.currency,
  );
  // Round trip from the trip's origin, estimated by the server; 0/unset = none.
  const transit = Number(trip.transitEstimate || 0);
  // Trips drafted with calculated costs also count the stay, food and so on.
  const planned = plannedSpending(trip, expenses);
  const totalSpent = planned ? planned.total : manualSpent + itineraryCost + transit;
  const plannedCost = totalSpent - manualSpent;
  const budget = trip.budget || 0;
  const remaining = budget - totalSpent;

  // "Spent" previously meant this whole total unconditionally — a user who
  // just created a trip and logged zero real expenses would see a nonzero
  // "Spent" figure the moment the AI itinerary's own entry-fee/cost
  // estimates got summed in, before a single rupee actually left their
  // pocket ("i have just created the trip why its showing spent?", a real
  // user report). The number itself is useful (it's how much of the
  // budget the current plan is on track to use), but calling it "Spent"
  // when it's entirely planned/estimated reads as the app claiming money
  // was already charged. Label reflects what's actually behind the figure.
  const spentLabel =
    manualSpent === 0 && plannedCost > 0
      ? "Estimated:"
      : manualSpent > 0 && plannedCost > 0
        ? "Spent and estimated:"
        : "Spent:";

  // One bar per category; planned stops count under Activities.
  const chartData = CATEGORIES.map((cat) => {
    if (planned) return { name: cat, value: planned.byCategory[cat] };
    let value = splitByCurrency(
      expenses.filter((e) => e.category === cat),
      trip.currency,
    ).inTripCurrency;

    // If the category is Activities, include the AI itinerary cost
    if (cat === "Activities" && itineraryCost > 0) {
      value += itineraryCost;
    }

    return { name: cat, value };
  }).filter((d) => d.value > 0);

  if (transit > 0) {
    chartData.push({ name: "Getting there and back", value: transit });
  }

  if (planned?.buffer) chartData.push({ name: "10% buffer", value: planned.buffer });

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

  const handleAdd = async () => {
    if (!newExpense.amount || !newExpense.description) {
      toast({
        title: "Add the amount and what it was",
        description: "Both are needed to save an expense.",
        variant: "destructive",
      });
      return;
    }
    if (Number(newExpense.amount) <= 0) {
      toast({
        title: "Check the amount",
        description: "It has to be more than zero.",
        variant: "destructive",
      });
      return;
    }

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
      useTripStore.getState().fetchTrip(trip.id!);
      setIsAdding(false);
      setNewExpense({
        amount: 0,
        currency: trip.currency || "INR",
        category: "Food",
        description: "",
      });
    } catch (error) {
      toast({
        title: "That expense didn't save",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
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
    if (Number(editExpense.amount) <= 0) {
      toast({
        title: "Check the amount",
        description: "It has to be more than zero.",
        variant: "destructive",
      });
      return;
    }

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
      useTripStore.getState().fetchTrip(trip.id!);
      cancelEdit();
    } catch (error) {
      toast({
        title: "That change didn't save",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const res = await apiRequest("DELETE", `/api/v1/trips/${trip.id}/expenses/${id}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error || `Failed to delete expense (${res.status})`);
      }
      useTripStore.getState().fetchTrip(trip.id!);
    } catch (error) {
      toast({
        title: "We couldn't delete that",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "destructive",
      });
    }
  };

  const money = (n: number, currency = trip.currency) =>
    `${getCurrencySymbol(currency)}${Math.abs(Math.round(n)).toLocaleString("en-IN")}`;
  const over = budget > 0 && remaining < 0;
  const biggest = Math.max(...chartData.map((d) => d.value), 1);

  return (
    <div className="grid gap-10">
      <section aria-label="Budget so far">
        <h2 className="h-tall">
          {budget === 0
            ? `${money(totalSpent)} so far`
            : `${money(remaining)} ${over ? "over budget" : "left"}`}
        </h2>
        {budget > 0 && (
          <div className="meter my-4" aria-hidden="true">
            <span style={{ width: `${Math.min((totalSpent / budget) * 100, 100)}%` }} />
          </div>
        )}
        <p>
          {spentLabel} {money(totalSpent)}
          {budget > 0 ? ` of ${money(budget)}.` : ". Set a budget to see what's left."}
        </p>
        {planned && (
          <p className="mt-2 text-muted-foreground">
            Stay, food and local transport are estimates. Once you've paid more than the estimate,
            we count what you paid.
          </p>
        )}
        {Object.keys(otherCurrencies).length > 0 && (
          <p className="mt-2 text-muted-foreground" data-testid="other-currency-expenses">
            Not counted: {formatOther(otherCurrencies)} in other currencies.
          </p>
        )}
        {transit > 0 && (
          <div
            className="mt-2 flex flex-wrap items-center justify-between gap-x-4 text-muted-foreground"
            data-testid="transit-estimate"
          >
            <p>
              Includes about {money(transit)} to get from {trip.origin} to {trip.destination} and
              back, a rough estimate.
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
          <dl className="mt-3 grid gap-4">
            {chartData.map((d) => (
              <div key={d.name}>
                <div className="flex items-baseline justify-between gap-4">
                  <dt>{d.name}</dt>
                  <dd className="num text-2xl">{money(d.value)}</dd>
                </div>
                <div className="meter mt-1.5" aria-hidden="true">
                  <span style={{ width: `${(d.value / biggest) * 100}%` }} />
                </div>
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
          {forecast?.estimatedFinalCost != null && (
            <p className="mt-2 text-muted-foreground">
              Atlas expects the trip to end up around {money(forecast.estimatedFinalCost)}.
            </p>
          )}
        </section>
      )}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="h-tall">Expenses</h2>
          {canEdit && !isAdding && (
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
            onChange={setNewExpense}
            onSave={handleAdd}
            onCancel={() => setIsAdding(false)}
          />
        )}
        {expenses.length === 0 && !isAdding && (
          <p className="py-4 text-muted-foreground">
            Nothing logged yet.{canEdit && " Add what you've paid so far."}
          </p>
        )}
        <ul className="rows mt-2">
          {expenses.map((expense) =>
            editingId === expense.id ? (
              <li key={expense.id}>
                <ExpenseFields
                  id="expense-edit"
                  value={editExpense}
                  onChange={setEditExpense}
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
                <span className="num text-3xl">
                  {money(Number(expense.amount), expense.currency)}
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

interface ExpenseFieldsProps {
  id: string;
  value: Partial<IExpense>;
  onChange: (next: Partial<IExpense>) => void;
  onSave: () => void;
  onCancel: () => void;
}

function ExpenseFields({ id, value, onChange, onSave, onCancel }: ExpenseFieldsProps) {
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
      <div className="trip-form-pair">
        <Field id={`${id}-amount`} label={`Amount (${getCurrencySymbol(value.currency)})`}>
          <Input
            id={`${id}-amount`}
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={value.amount || ""}
            onChange={(e) => onChange({ ...value, amount: Number(e.target.value) })}
          />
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
        <Button type="submit" variant="secondary">
          Save expense
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
