import { Feature } from "./features.js";
import { PLANS, planForUser, usageForUser, type PublicUser } from "@lege/core";
import type { Db } from "@lege/db";
import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { DB } from "./infra.module.js";
import { CurrentUser, SessionGuard } from "./session.js";

/** The service is free for everybody: one plan with fair-use limits, nothing is sold. */
@Controller("v1/plans")
export class PlansController {
  @Get()
  list() {
    return { plans: PLANS, billingEnabled: false };
  }
}

@Feature("accounts")
@UseGuards(SessionGuard)
@Controller("v1/me/plan")
export class MyPlanController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async get(@CurrentUser() user: PublicUser) {
    const now = new Date();
    const plan = await planForUser(this.db, user.id, now);
    return { planCode: plan.code, planName: plan.name, limits: plan.limits, usage: await usageForUser(this.db, user.id, now), billingEnabled: false };
  }
}
