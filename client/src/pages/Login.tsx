import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate } from "react-router";
import type { z } from "zod";
import { LoginRequestSchema } from "@mrag/shared";
import { useAuth } from "../auth/AuthContext";
import { AuthLayout, FormError } from "../components/AuthLayout";
import { Button } from "../components/ui/Button";
import { TextField } from "../components/ui/TextField";
import { applyServerError } from "../lib/forms";

type Input = z.input<typeof LoginRequestSchema>;
type Output = z.output<typeof LoginRequestSchema>;

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/chat";
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Input, unknown, Output>({ resolver: zodResolver(LoginRequestSchema), defaultValues: { email: "", password: "" } });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await login(values);
      navigate(from, { replace: true });
    } catch (err) {
      applyServerError(err, setError, ["email", "password"]);
    }
  });

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to keep asking your files."
      tagline="Answers you can trace back to the source."
      footer={
        <>
          New here?{" "}
          <Link to="/register" className="font-semibold text-brand-ink hover:text-brand-ink-strong">
            Create an account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <FormError message={errors.root?.server?.message} />
        <TextField label="Email" type="email" size="lg" placeholder="you@example.com" autoComplete="email" error={errors.email?.message} {...register("email")} />
        <TextField label="Password" type="password" size="lg" placeholder="Your password" autoComplete="current-password" error={errors.password?.message} {...register("password")} />
        <Button type="submit" size="lg" loading={isSubmitting} className="w-full">
          Log in
        </Button>
      </form>
    </AuthLayout>
  );
}
