import { useCallback, useEffect, useState } from "react";
import { api, errorMessage } from "./api";

export type Teacher = { id: number; name: string; email: string; phone: string; is_active: boolean };

export function useTeachers() {
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setTeachers(await api.list<Teacher>("/teachers/")); setError(""); }
    catch (caught) { setError(errorMessage(caught)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { teachers, error, load };
}
