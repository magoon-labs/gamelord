import { CheckCircle2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import {
  ALL_COMPLETION_STATUSES,
  COMPLETION_STATUS_OPTIONS,
} from "../utils/completionStatusFilter";

export interface CompletionStatusFilterSelectProps {
  onValueChange: (status: string) => void;
  /** Selected completion status, or `ALL_COMPLETION_STATUSES`. */
  value: string;
}

/** Toolbar Select for narrowing the library by completion status. */
export function CompletionStatusFilterSelect({
  onValueChange,
  value,
}: CompletionStatusFilterSelectProps) {
  return (
    <Select onValueChange={onValueChange} value={value}>
      <SelectTrigger aria-label="Filter by completion status" className="w-[160px]">
        <CheckCircle2 className="h-4 w-4 mr-2 shrink-0" />
        <SelectValue placeholder="Status" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_COMPLETION_STATUSES}>All Statuses</SelectItem>
        {COMPLETION_STATUS_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
