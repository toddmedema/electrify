import { Button, Stack, Typography } from "@mui/material";

/** A filter hid existing results. Keep the way back next to the explanation. */
export default function EmptyResults({
  message,
  action,
  onReset,
}: {
  message: string;
  action: string;
  onReset: () => void;
}) {
  return (
    <Stack spacing={1} sx={{ alignItems: "flex-start" }}>
      <Typography role="status" variant="body2" color="text.secondary">
        {message}
      </Typography>
      <Button onClick={onReset}>{action}</Button>
    </Stack>
  );
}
