import React from "react";
import { Check, X } from "lucide-react";
import { cn } from "../utils";
import type { HdrCapabilities } from "../webgl/hdrCapabilities";

interface Requirement {
  key: keyof HdrCapabilities;
  label: string;
  /** How the explanation names this when it's missing. */
  need: string;
}

// Auto HDR turns on only when all of these are present (see `isHdrCapable`).
const REQUIREMENTS: Array<Requirement> = [
  { key: "hdrDisplay", label: "HDR display", need: "an HDR display" },
  { key: "p3Gamut", label: "P3 color", need: "P3 color" },
  { key: "floatBackbuffer", label: "Float backbuffer", need: "a float backbuffer" },
];

const listFormat = new Intl.ListFormat("en", { type: "conjunction" });

export interface HdrCapabilityListProps {
  capabilities: HdrCapabilities;
  className?: string;
}

/** Read-only list of what HDR output needs, and which parts this display has. */
export const HdrCapabilityList: React.FC<HdrCapabilityListProps> = ({
  capabilities,
  className,
}) => {
  const missing = REQUIREMENTS.filter(({ key }) => !capabilities[key]);

  return (
    <div className={cn("rounded-md border bg-muted/30 px-3 py-2 text-xs", className)}>
      <div className="font-medium">Display capabilities</div>
      <dl className="mt-1.5 space-y-1">
        {REQUIREMENTS.map(({ key, label }) => {
          const supported = capabilities[key];
          const Icon = supported ? Check : X;
          return (
            <div key={key} className="flex items-center justify-between">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="flex items-center gap-1">
                <Icon
                  aria-hidden
                  className={cn("h-3 w-3", supported ? "text-green-500" : "text-muted-foreground")}
                />
                {supported ? "Yes" : "No"}
              </dd>
            </div>
          );
        })}
      </dl>
      {missing.length > 0 && (
        <p className="mt-2 border-t pt-2 text-muted-foreground">
          HDR needs {listFormat.format(missing.map(({ need }) => need))}.
        </p>
      )}
    </div>
  );
};
