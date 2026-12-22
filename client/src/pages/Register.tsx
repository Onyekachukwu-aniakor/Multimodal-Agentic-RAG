import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import type { z } from "zod";
import { PASSWORD_MIN, RegisterRequestSchema } from "@mrag/shared";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout, FormError } from "../components/AuthLayout";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { applyServerError } from "../lib/forms";

type Input = z.input<typeof RegisterRequestSchema>;
type Output = z.output<typeof RegisterRequestSchema>;

/** A bar that fills up towards the minimum password length. */
function PasswordMeter({ length }: { length: number }) {
  const ok = length >= PASSWORD_MIN;
  return (
    <span className="flex items-center gap-2">
      <span className="h-1 flex-1 overflow-hidden rounded bg-slate-200" aria-hidden>
        <span className="btn-gradient block h-full transition-all" style={{ width: `${Math.min(100, (length / PASSWORD_MIN) * 100)}%` }} />
      </span>
      <span className={ok ? "text-brand-ink" : undefined}>{ok ? "Long enough" : `At least ${PASSWORD_MIN} characters`}</span>
    </span>
  );
}

export function RegisterPage() {
  const { register: signUp } = useAuth();
  const navigate = useNavigate();
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Input, unknown, Output>({
    resolver: zodResolver(RegisterRequestSchema),
    defaultValues: { name: "", email: "", password: "" },
  });

  const password = useWatch({ control, name: "password" }) ?? "";

  const onSubmit = handleSubmit(async (values) => {
    try {
      await signUp(values);
      navigate("/chat", { replace: true });
    } catch (err) {
      applyServerError(err, setError, ["name", "email", "password"]);
    }
  });

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Free to start. Upload your first file right after."
      tagline="Turn a pile of files into answers in minutes."
      footer={
        <>
          Already have an account?{" "}
          <Link to="/login" className="font-semibold text-brand-ink hover:text-brand-ink-strong">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <FormError message={errors.root?.server?.message} />
        <TextField label="Name" size="lg" placeholder="Your name" autoComplete="name" error={errors.name?.message} {...register("name")} />
        <TextField label="Email" type="email" size="lg" placeholder="you@example.com" autoComplete="email" error={errors.email?.message} {...register("email")} />
        <TextField
          label="Password"
          type="password"
          size="lg"
          hint={<PasswordMeter length={password.length} />}
          autoComplete="new-password"
          placeholder={`At least ${PASSWORD_MIN} characters`}
          error={errors.password?.message}
          {...register("password")}
        />
        <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
