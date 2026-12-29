import { useEffect, useRef, useState } from "react";
import { Box, Button, Typography } from "@mui/material";
import AppIcon from "./AppIcon";
import { AppleLogoIcon } from "@phosphor-icons/react/dist/csr/AppleLogo";
import { GoogleLogoIcon } from "@phosphor-icons/react/dist/csr/GoogleLogo";
import { login, SignInOptions, SignInProvider } from "../../Globals";
import MailingListCheckbox from "./MailingListCheckbox";

/** Keep both account providers together, including in narrow dialogs. */
export default function SignInButtons({
  disabled = false,
  onSignIn = login,
}: {
  disabled?: boolean;
  onSignIn?: (options: SignInOptions) => Promise<boolean>;
}): React.JSX.Element {
  const pending = useRef(false);
  const [mailingList, setMailingList] = useState(false);
  const [busy, setBusy] = useState<SignInProvider>();
  const [error, setError] = useState(false);
  const retry = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (
      error &&
      !busy &&
      (document.activeElement === document.body ||
        document.activeElement?.getAttribute("role") === "dialog")
    )
      retry.current?.focus({ preventScroll: true });
  }, [busy, error]);
  const signIn = async (
    provider: SignInProvider,
    button: HTMLButtonElement,
  ) => {
    if (pending.current) return;
    pending.current = true;
    retry.current = button;
    setBusy(provider);
    setError(false);
    try {
      if (!(await onSignIn({ provider, mailingList }))) setError(true);
    } catch {
      setError(true);
    } finally {
      pending.current = false;
      setBusy(undefined);
    }
  };
  return (
    <Box sx={{ width: "100%", maxWidth: 400, minWidth: 0 }}>
      <MailingListCheckbox
        checked={mailingList}
        onChange={setMailingList}
        disabled={disabled || !!busy}
      />
      {error && (
        <Typography role="alert" color="error" variant="body2" sx={{ mt: 1 }}>
          Couldn't finish sign-in. Try again, or use the provider you used
          before.
        </Typography>
      )}
      <Box
        role="group"
        aria-label="Sign in"
        aria-busy={!!busy}
        sx={{
          display: "grid",
          mt: 1,
          // Keep both columns even when fallback fonts narrow the Settings row.
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          'html[data-interface-scale]:not([data-interface-scale="1"]) &': {
            gridTemplateColumns:
              "repeat(auto-fit, minmax(min(100%, 6.5rem), 1fr))",
            gridAutoRows: "1fr",
          },
          gap: 1,
        }}
      >
        {(["google", "apple"] as const).map((provider) => {
          const label = `Sign in with ${provider === "google" ? "Google" : "Apple"}`;
          return (
            <Button
              key={provider}
              variant="outlined"
              color="primary"
              startIcon={
                provider === "google" ? (
                  <AppIcon glyph={GoogleLogoIcon} weight="fill" />
                ) : (
                  <AppIcon glyph={AppleLogoIcon} weight="fill" />
                )
              }
              disabled={disabled || !!busy}
              aria-label={label}
              onClick={(event) => void signIn(provider, event.currentTarget)}
              sx={{
                minWidth: 0,
                minHeight: 44,
                lineHeight: 1.4,
                "& .MuiButton-startIcon": { flexShrink: 0 },
              }}
            >
              <span className="signInLabel">
                {busy === provider ? "Signing in…" : label}
              </span>
            </Button>
          );
        })}
      </Box>
    </Box>
  );
}
