import { useEffect, useState } from "react";
import { api } from "../api";

interface Config {
  /** Password reset and email invites need a mail service, which is optional. */
  email: boolean;
}

let loading: Promise<Config> | null = null;

export function useConfig(): Config {
  const [config, setConfig] = useState<Config>({ email: false });
  useEffect(() => {
    loading ??= api.config();
    loading.then(setConfig, () => (loading = null));
  }, []);
  return config;
}
