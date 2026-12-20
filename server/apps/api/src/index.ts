// Vercel entry: Vercel detects the default-exported Express app. It requires this
// file to import express itself, so the app is created here.
import "./loadEnv.js";
import express from "express";
import { configureApp } from "./createApp.js";

const app = configureApp(express());
export default app;
