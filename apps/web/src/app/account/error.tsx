"use client";

import { RetryingError } from "../../components/retrying-error";

export default function AccountError({ retry }: { retry: () => void }) {
  return <RetryingError retry={retry} title="We couldn’t load your account"
    message="The account service may be temporarily unavailable. Please try again." />;
}
