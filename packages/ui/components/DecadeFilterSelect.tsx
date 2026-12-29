import { Calendar } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { ALL_DECADES } from "../utils/decadeFilter";

export interface DecadeFilterSelectProps {
  /** Distinct decades to offer, already sorted chronologically. The control is hidden when empty. */
  decades: Array<string>;
  onValueChange: (decade: string) => void;
  /** Selected decade, or `ALL_DECADES`. */
  value: string;
}

/** Toolbar Select for narrowing the library to one release decade. */
export function DecadeFilterSelect({ decades, onValueChange, value }: DecadeFilterSelectProps) {
  if (decades.length === 0) {
    return null;
  }

  return (
    <Select onValueChange={onValueChange} value={value}>
      <SelectTrigger aria-label="Filter by decade" className="w-[150px]">
        <Calendar className="h-4 w-4 mr-2 shrink-0" />
        <SelectValue placeholder="Decade" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_DECADES}>All Decades</SelectItem>
        {decades.map((decade) => (
          <SelectItem key={decade} value={decade}>
            {decade}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
