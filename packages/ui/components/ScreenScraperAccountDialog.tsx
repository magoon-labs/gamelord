import React from "react";
import {
  ScreenScraperAccountForm,
  type ScreenScraperAccountFormProps,
} from "./ScreenScraperAccountForm";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

export interface ScreenScraperAccountDialogProps extends Omit<
  ScreenScraperAccountFormProps,
  "onCancel"
> {
  /** Called for Cancel, Escape, and clicks outside the dialog. */
  onClose: () => void;
  open: boolean;
}

/** Dialog for connecting a ScreenScraper account. Open it only when the user asks for artwork. */
export const ScreenScraperAccountDialog: React.FC<ScreenScraperAccountDialogProps> = ({
  onClose,
  open,
  ...formProps
}) => (
  <Dialog
    onOpenChange={(nextOpen) => {
      if (!nextOpen) {
        onClose();
      }
    }}
    open={open}
  >
    <DialogContent aria-describedby={undefined} className="sm:max-w-md" hideCloseButton>
      <DialogTitle>Connect ScreenScraper</DialogTitle>
      <ScreenScraperAccountForm {...formProps} onCancel={onClose} />
    </DialogContent>
  </Dialog>
);
