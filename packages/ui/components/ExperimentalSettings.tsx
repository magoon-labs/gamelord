import * as React from "react";
import { SectionHeading, SettingRow } from "./SettingRow";
import { Switch } from "./ui/switch";

export interface ExperimentalFeature {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  /** A running game keeps the old value until the next launch. */
  appliesOnNextLaunch?: boolean;
}

export interface ExperimentalSettingsProps {
  features: Array<ExperimentalFeature>;
  onChange: (id: string, enabled: boolean) => void;
  /** Why the last change wasn't saved. */
  error?: string;
}

/** The Experimental tab in Settings: one switch per feature flag. */
export const ExperimentalSettings: React.FC<ExperimentalSettingsProps> = ({
  features,
  onChange,
  error,
}) => (
  <div>
    <SectionHeading>Experimental</SectionHeading>
    <p className="text-xs text-muted-foreground mb-3">
      These features are unfinished. They may change or stop working.
    </p>
    {features.map(({ appliesOnNextLaunch, description, enabled, id, name }) => (
      <SettingRow
        key={id}
        label={name}
        description={
          <span id={`experimental-${id}`}>
            {description}
            {appliesOnNextLaunch && (
              <span className="block">Applies the next time you launch a game.</span>
            )}
          </span>
        }
      >
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => onChange(id, checked)}
          aria-label={name}
          aria-describedby={`experimental-${id}`}
        />
      </SettingRow>
    ))}
    {error && (
      <p role="alert" className="text-xs text-destructive mt-2 animate-in fade-in">
        {error}
      </p>
    )}
  </div>
);
