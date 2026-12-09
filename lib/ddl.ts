/**
 * Schema DDL, applied idempotently by `npm run db:migrate` and the seed script.
 * Kept as raw SQL so it runs against both a local libSQL file and Turso.
 */
export const DDL = `
CREATE TABLE IF NOT EXISTS resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  mobile TEXT,
  designation TEXT,
  current_ctc REAL,
  revised_ctc REAL,
  revised_effective_from TEXT,
  primary_skill TEXT,
  secondary_skill TEXT,
  other_skills TEXT NOT NULL DEFAULT '[]',
  exit_date TEXT,
  exit_notes TEXT,
  exit_recorded_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS res_primary_skill_idx ON resources(primary_skill);
CREATE INDEX IF NOT EXISTS res_exit_idx ON resources(exit_date);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_name TEXT NOT NULL,
  spoc_name TEXT, spoc_email TEXT, spoc_mobile TEXT, spoc_designation TEXT,
  account_name TEXT, account_email TEXT, account_mobile TEXT,
  alt_spoc_name TEXT, alt_spoc_email TEXT, alt_spoc_mobile TEXT, alt_spoc_designation TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  project_name TEXT NOT NULL,
  manager_name TEXT, manager_email TEXT, manager_mobile TEXT, manager_designation TEXT,
  timesheet_version TEXT NOT NULL DEFAULT 'v1',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS proj_client_idx ON projects(client_id);

CREATE TABLE IF NOT EXISTS deployments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  project_id INTEGER NOT NULL REFERENCES projects(id),
  agreement_id INTEGER REFERENCES agreements(id),
  deployment_type TEXT NOT NULL DEFAULT 'billable',
  allocation_percentage INTEGER NOT NULL DEFAULT 100,
  start_date TEXT NOT NULL,
  end_date TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  billing_amount REAL NOT NULL DEFAULT 0,
  commission_amount REAL NOT NULL DEFAULT 0,
  operations_overhead REAL NOT NULL DEFAULT 0,
  gst_applicable INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  timesheet_version TEXT,
  full_day_hours REAL NOT NULL DEFAULT 8,
  approval_cadence TEXT NOT NULL DEFAULT 'weekly',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS depl_resource_idx ON deployments(resource_id);
CREATE INDEX IF NOT EXISTS depl_project_idx ON deployments(project_id);
CREATE INDEX IF NOT EXISTS depl_status_idx ON deployments(status);
CREATE INDEX IF NOT EXISTS depl_agreement_idx ON deployments(agreement_id);

CREATE TABLE IF NOT EXISTS agreements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  parent_agreement_id INTEGER,
  agreement_number TEXT,
  title TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'individual',
  currency TEXT NOT NULL DEFAULT 'INR',
  value REAL NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  renewal_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS agr_project_idx ON agreements(project_id);
CREATE INDEX IF NOT EXISTS agr_parent_idx ON agreements(parent_agreement_id);
CREATE INDEX IF NOT EXISTS agr_status_idx ON agreements(status);

CREATE TABLE IF NOT EXISTS agreement_resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_id INTEGER NOT NULL REFERENCES agreements(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  billing_amount REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS agrres_agreement_idx ON agreement_resources(agreement_id);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  agreement_id INTEGER REFERENCES agreements(id),
  invoice_number TEXT,
  scope TEXT NOT NULL DEFAULT 'individual',
  period_from TEXT NOT NULL,
  period_to TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  fx_rate_to_inr REAL NOT NULL DEFAULT 1,
  amount REAL NOT NULL,
  gst_amount REAL NOT NULL DEFAULT 0,
  invoice_date TEXT,
  due_date TEXT,
  collected_date TEXT,
  status TEXT NOT NULL DEFAULT 'not_raised',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS inv_project_idx ON invoices(project_id);
CREATE INDEX IF NOT EXISTS inv_agreement_idx ON invoices(agreement_id);
CREATE INDEX IF NOT EXISTS inv_status_idx ON invoices(status);

CREATE TABLE IF NOT EXISTS invoice_resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  monthly_rate REAL NOT NULL DEFAULT 0,
  working_days REAL,
  leave_days REAL NOT NULL DEFAULT 0,
  paid_leave_days REAL NOT NULL DEFAULT 0,
  unpaid_leave_days REAL NOT NULL DEFAULT 0,
  deployment_date TEXT,
  last_working_date TEXT,
  billed_days REAL,
  amount REAL NOT NULL DEFAULT 0,
  leave_from_timesheet INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS invres_invoice_idx ON invoice_resources(invoice_id);

CREATE TABLE IF NOT EXISTS opportunities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER REFERENCES clients(id),
  company_name TEXT NOT NULL,
  title TEXT NOT NULL,
  experience_min INTEGER,
  experience_max INTEGER,
  primary_skill TEXT,
  secondary_skill TEXT,
  other_skills TEXT NOT NULL DEFAULT '[]',
  work_mode TEXT,
  location TEXT,
  timezone TEXT,
  engagement_type TEXT,
  required_count INTEGER NOT NULL DEFAULT 1,
  currency TEXT NOT NULL DEFAULT 'INR',
  budget_min REAL,
  budget_max REAL,
  deal_value REAL,
  hiring_budget_min REAL,
  hiring_budget_max REAL,
  jd_content TEXT,
  working_days TEXT,
  working_hours TEXT,
  duration_months INTEGER,
  stage TEXT NOT NULL DEFAULT 'requirement',
  priority TEXT DEFAULT 'medium',
  owner TEXT,
  owner_user_id INTEGER,
  lead_owner_user_id INTEGER,
  sales_owner_user_id INTEGER,
  prospect_id INTEGER REFERENCES prospects(id),
  lead_id INTEGER REFERENCES leads(id),
  next_step TEXT,
  next_step_date TEXT,
  closed_reason TEXT,
  is_listed INTEGER NOT NULL DEFAULT 0,
  listed_at TEXT,
  public_title TEXT,
  public_company_label TEXT,
  jd_updated_at TEXT,
  show_client_name INTEGER NOT NULL DEFAULT 0,
  share_token TEXT NOT NULL UNIQUE,
  converted_project_id INTEGER REFERENCES projects(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS opp_stage_idx ON opportunities(stage);
CREATE INDEX IF NOT EXISTS opp_client_idx ON opportunities(client_id);
CREATE INDEX IF NOT EXISTS opp_token_idx ON opportunities(share_token);

CREATE TABLE IF NOT EXISTS candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER REFERENCES resources(id),
  name TEXT NOT NULL,
  email TEXT,
  mobile TEXT,
  current_designation TEXT,
  experience_years REAL,
  primary_skill TEXT,
  secondary_skill TEXT,
  other_skills TEXT NOT NULL DEFAULT '[]',
  current_ctc REAL,
  expected_ctc REAL,
  notice_period_days INTEGER,
  location TEXT,
  last_working_date TEXT,
  source TEXT NOT NULL DEFAULT 'in_house',
  source_name TEXT,
  resume_url TEXT,
  created_by_user_id INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS cand_source_idx ON candidates(source);
CREATE INDEX IF NOT EXISTS cand_skill_idx ON candidates(primary_skill);
CREATE INDEX IF NOT EXISTS cand_resource_idx ON candidates(resource_id);

CREATE TABLE IF NOT EXISTS opportunity_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  candidate_id INTEGER NOT NULL REFERENCES candidates(id),
  status TEXT NOT NULL DEFAULT 'mapped',
  interview_round INTEGER NOT NULL DEFAULT 0,
  interview_date TEXT,
  feedback TEXT,
  expected_billing REAL,
  status_changed_at TEXT,
  offered_at TEXT,
  expected_join_date TEXT,
  user_id INTEGER,
  updated_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(opportunity_id, candidate_id)
);
CREATE INDEX IF NOT EXISTS oppcand_opp_idx ON opportunity_candidates(opportunity_id);
CREATE INDEX IF NOT EXISTS oppcand_cand_idx ON opportunity_candidates(candidate_id);

CREATE TABLE IF NOT EXISTS opportunity_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'internal',
  user_id INTEGER,
  body TEXT NOT NULL,
  is_followup INTEGER NOT NULL DEFAULT 0,
  follow_up_date TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS oppcomment_opp_idx ON opportunity_comments(opportunity_id);

CREATE TABLE IF NOT EXISTS opportunity_stage_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  note TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS oppstage_opp_idx ON opportunity_stage_history(opportunity_id);

CREATE TABLE IF NOT EXISTS opportunity_assignees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL,
  assigned_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS assignee_opp_idx ON opportunity_assignees(opportunity_id);
CREATE INDEX IF NOT EXISTS assignee_user_idx ON opportunity_assignees(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS assignee_uniq ON opportunity_assignees(opportunity_id, user_id);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  segment TEXT,
  channel TEXT NOT NULL DEFAULT 'mixed',
  start_date TEXT,
  end_date TEXT,
  status TEXT NOT NULL DEFAULT 'planned',
  owner_user_id INTEGER,
  notes TEXT,
  created_by_user_id INTEGER,
  deactivated_at TEXT,
  deactivated_by_user_id INTEGER,
  deactivated_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS prospects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_name TEXT NOT NULL,
  contact_name TEXT,
  contact_email TEXT,
  contact_mobile TEXT,
  notes TEXT,
  created_by_user_id INTEGER,
  converted_client_id INTEGER REFERENCES clients(id),
  stage TEXT NOT NULL DEFAULT 'new',
  temperature TEXT NOT NULL DEFAULT 'cold',
  owner_user_id INTEGER,
  source TEXT,
  campaign_id INTEGER REFERENCES campaigns(id),
  website TEXT,
  industry TEXT,
  location TEXT,
  dead_reason TEXT,
  deactivated_at TEXT,
  deactivated_by_user_id INTEGER,
  deactivated_reason TEXT,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS prospect_name_idx ON prospects(company_name);
CREATE INDEX IF NOT EXISTS prospect_owner_idx ON prospects(owner_user_id);
CREATE INDEX IF NOT EXISTS prospect_campaign_idx ON prospects(campaign_id);

CREATE TABLE IF NOT EXISTS prospect_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  designation TEXT,
  email TEXT,
  mobile TEXT,
  linkedin TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS pcontact_prospect_idx ON prospect_contacts(prospect_id);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER REFERENCES prospects(id),
  client_id INTEGER REFERENCES clients(id),
  company_name TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT,
  temperature TEXT NOT NULL DEFAULT 'warm',
  bant_budget INTEGER NOT NULL DEFAULT 0,
  bant_authority INTEGER NOT NULL DEFAULT 0,
  bant_need INTEGER NOT NULL DEFAULT 0,
  bant_timeline INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  lead_owner_user_id INTEGER,
  sales_owner_user_id INTEGER,
  suggested_sales_user_id INTEGER,
  handed_off_at TEXT,
  closed_reason TEXT,
  created_by_user_id INTEGER,
  currency TEXT,
  budget_min REAL,
  budget_max REAL,
  experience_min INTEGER,
  experience_max INTEGER,
  location TEXT,
  jd_content TEXT,
  required_count INTEGER,
  working_hours TEXT,
  working_days TEXT,
  work_mode TEXT,
  duration_months INTEGER,
  deactivated_at TEXT,
  deactivated_by_user_id INTEGER,
  deactivated_reason TEXT,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS lead_prospect_idx ON leads(prospect_id);
CREATE INDEX IF NOT EXISTS lead_status_idx ON leads(status);
CREATE INDEX IF NOT EXISTS lead_lead_owner_idx ON leads(lead_owner_user_id);
CREATE INDEX IF NOT EXISTS lead_sales_owner_idx ON leads(sales_owner_user_id);

CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER REFERENCES prospects(id),
  lead_id INTEGER REFERENCES leads(id),
  campaign_id INTEGER REFERENCES campaigns(id),
  contact_id INTEGER REFERENCES prospect_contacts(id) ON DELETE SET NULL,
  target_id INTEGER,
  type TEXT NOT NULL,
  activity_date TEXT NOT NULL,
  outcome TEXT,
  notes TEXT,
  next_follow_up TEXT,
  attendees TEXT,
  next_step TEXT,
  by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS activity_prospect_idx ON activities(prospect_id);
CREATE INDEX IF NOT EXISTS activity_lead_idx ON activities(lead_id);
CREATE INDEX IF NOT EXISTS activity_campaign_idx ON activities(campaign_id);
CREATE INDEX IF NOT EXISTS activity_target_idx ON activities(target_id);
CREATE INDEX IF NOT EXISTS activity_follow_up_idx ON activities(next_follow_up);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  is_team_lead INTEGER NOT NULL DEFAULT 0,
  applications_seen_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  email TEXT,
  session_version INTEGER NOT NULL DEFAULT 0,
  interviewer_duty INTEGER NOT NULL DEFAULT 0,
  access_until TEXT,
  resource_id INTEGER REFERENCES resources(id),
  has_password INTEGER NOT NULL DEFAULT 1,
  sessions_revoked_at TEXT,
  last_sign_in_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS users_username_idx ON users(username);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users(email);
CREATE UNIQUE INDEX IF NOT EXISTS users_resource_uq ON users(resource_id);

CREATE TABLE IF NOT EXISTS password_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  cancelled_at TEXT,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS password_links_user_idx ON password_links(user_id);

CREATE TABLE IF NOT EXISTS account_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_user_id INTEGER,
  actor_user_id INTEGER,
  kind TEXT NOT NULL,
  method TEXT,
  attempted_identifier TEXT,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS account_events_subject_idx ON account_events(subject_user_id);
CREATE INDEX IF NOT EXISTS account_events_created_idx ON account_events(created_at);

CREATE TABLE IF NOT EXISTS export_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_name TEXT NOT NULL,
  list TEXT NOT NULL,
  mode TEXT NOT NULL,
  fields TEXT NOT NULL,
  filters TEXT NOT NULL DEFAULT '{}',
  row_count INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS export_events_created_idx ON export_events(created_at);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  referrer_name TEXT NOT NULL,
  referrer_email TEXT,
  referrer_mobile TEXT,
  candidate_name TEXT NOT NULL,
  candidate_email TEXT,
  candidate_mobile TEXT,
  experience_years REAL,
  notice_period_days INTEGER,
  current_ctc REAL,
  expected_ctc REAL,
  notes TEXT,
  kind TEXT NOT NULL DEFAULT 'referral',
  status TEXT NOT NULL DEFAULT 'new',
  converted_candidate_id INTEGER REFERENCES candidates(id),
  decided_by_user_id INTEGER,
  referred_by_resource_id INTEGER REFERENCES resources(id),
  contact_status TEXT NOT NULL DEFAULT 'not_contacted',
  contact_note TEXT,
  last_contacted_at TEXT,
  contacted_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS referral_opportunity_idx ON referrals(opportunity_id);
CREATE INDEX IF NOT EXISTS referral_status_idx ON referrals(status);
CREATE INDEX IF NOT EXISTS referral_kind_idx ON referrals(kind);
CREATE INDEX IF NOT EXISTS opp_listed_idx ON opportunities(is_listed);

CREATE TABLE IF NOT EXISTS rating_criteria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  description TEXT,
  scope TEXT NOT NULL DEFAULT 'global',
  opportunity_id INTEGER REFERENCES opportunities(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS crit_scope_idx ON rating_criteria(scope);
CREATE INDEX IF NOT EXISTS crit_opportunity_idx ON rating_criteria(opportunity_id);

CREATE TABLE IF NOT EXISTS candidate_interviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_candidate_id INTEGER NOT NULL REFERENCES opportunity_candidates(id) ON DELETE CASCADE,
  round INTEGER NOT NULL DEFAULT 1,
  mode TEXT NOT NULL DEFAULT 'internal_screening',
  scheduled_at TEXT,
  held_at TEXT,
  outcome TEXT,
  feedback TEXT,
  recommendation TEXT,
  questions_asked TEXT,
  logged_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS interview_mapping_idx ON candidate_interviews(opportunity_candidate_id);
CREATE INDEX IF NOT EXISTS interview_scheduled_idx ON candidate_interviews(scheduled_at);

CREATE TABLE IF NOT EXISTS interview_panel (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  interview_id INTEGER NOT NULL REFERENCES candidate_interviews(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  designation TEXT,
  user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS panel_interview_idx ON interview_panel(interview_id);

CREATE TABLE IF NOT EXISTS candidate_ratings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  opportunity_candidate_id INTEGER NOT NULL REFERENCES opportunity_candidates(id) ON DELETE CASCADE,
  criterion_id INTEGER NOT NULL REFERENCES rating_criteria(id),
  interview_id INTEGER REFERENCES candidate_interviews(id) ON DELETE CASCADE,
  score INTEGER NOT NULL,
  note TEXT,
  rated_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rating_mapping_idx ON candidate_ratings(opportunity_candidate_id);
CREATE INDEX IF NOT EXISTS rating_criterion_idx ON candidate_ratings(criterion_id);

CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  user_id INTEGER,
  user_name TEXT NOT NULL,
  opportunity_id INTEGER REFERENCES opportunities(id),
  candidate_id INTEGER REFERENCES candidates(id),
  title TEXT NOT NULL,
  inputs TEXT NOT NULL DEFAULT '{}',
  output TEXT,
  error TEXT,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS agentrun_agent_idx ON agent_runs(agent);
CREATE INDEX IF NOT EXISTS agentrun_opportunity_idx ON agent_runs(opportunity_id);
CREATE INDEX IF NOT EXISTS agentrun_created_idx ON agent_runs(created_at);

CREATE TABLE IF NOT EXISTS timesheet_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deployment_id INTEGER NOT NULL REFERENCES deployments(id),
  entry_date TEXT NOT NULL,
  entry_type TEXT NOT NULL DEFAULT 'work',
  hours REAL NOT NULL DEFAULT 0,
  task TEXT,
  task_kind TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  submitted_at TEXT,
  reviewed_by_user_id INTEGER,
  reviewed_at TEXT,
  rejection_reason TEXT,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ts_deployment_date_idx ON timesheet_entries(deployment_id, entry_date);
CREATE INDEX IF NOT EXISTS ts_status_idx ON timesheet_entries(status);

CREATE TABLE IF NOT EXISTS holidays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER REFERENCES clients(id),
  holiday_date TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS holiday_date_idx ON holidays(holiday_date);

CREATE TABLE IF NOT EXISTS skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS skills_name_uq ON skills(lower(name));

CREATE TABLE IF NOT EXISTS resource_skills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  skill_id INTEGER NOT NULL REFERENCES skills(id),
  level INTEGER NOT NULL,
  note TEXT,
  assessed_by_user_id INTEGER,
  assessed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS resource_skill_uq ON resource_skills(resource_id, skill_id);
CREATE INDEX IF NOT EXISTS resource_skill_skill_idx ON resource_skills(skill_id);

CREATE TABLE IF NOT EXISTS review_criteria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS performance_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deployment_id INTEGER NOT NULL REFERENCES deployments(id),
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  summary TEXT,
  strengths TEXT,
  improvements TEXT,
  client_feedback TEXT,
  client_feedback_by TEXT,
  client_feedback_date TEXT,
  submitted_at TEXT,
  submitted_by_user_id INTEGER,
  approved_at TEXT,
  approved_by_user_id INTEGER,
  returned_reason TEXT,
  created_by_user_id INTEGER,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS perf_review_dep_period_uq ON performance_reviews(deployment_id, period);
CREATE INDEX IF NOT EXISTS perf_review_resource_idx ON performance_reviews(resource_id);
CREATE INDEX IF NOT EXISTS perf_review_period_idx ON performance_reviews(period);

CREATE TABLE IF NOT EXISTS performance_review_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES performance_reviews(id) ON DELETE CASCADE,
  criterion_id INTEGER NOT NULL REFERENCES review_criteria(id),
  score INTEGER NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS perf_score_uq ON performance_review_scores(review_id, criterion_id);

-- Criteria added by hand to ONE review (one resource, one month). Not part of
-- review_criteria, so they never reach anyone else's review or the trend columns.
CREATE TABLE IF NOT EXISTS performance_review_extra_scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES performance_reviews(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  description TEXT,
  score INTEGER,
  note TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS perf_extra_uq ON performance_review_extra_scores(review_id, lower(label));

-- Each submit locks a review as a numbered snapshot, so a reopened and
-- resubmitted review can be compared with what it said before.
CREATE TABLE IF NOT EXISTS performance_review_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES performance_reviews(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  locked_by_user_id INTEGER,
  locked_at TEXT NOT NULL,
  change_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS perf_version_uq ON performance_review_versions(review_id, version);

CREATE TABLE IF NOT EXISTS account_review_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  review_id INTEGER NOT NULL REFERENCES account_reviews(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot TEXT NOT NULL,
  locked_by_user_id INTEGER,
  locked_at TEXT NOT NULL,
  change_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS account_version_uq ON account_review_versions(review_id, version);

CREATE TABLE IF NOT EXISTS account_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES clients(id),
  period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  rating TEXT,
  summary TEXT,
  risks TEXT,
  opportunities TEXT,
  actions TEXT,
  submitted_at TEXT,
  submitted_by_user_id INTEGER,
  approved_at TEXT,
  approved_by_user_id INTEGER,
  returned_reason TEXT,
  created_by_user_id INTEGER,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS account_review_client_period_uq ON account_reviews(client_id, period);
CREATE INDEX IF NOT EXISTS account_review_period_idx ON account_reviews(period);
CREATE TABLE IF NOT EXISTS leave_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  half_day INTEGER NOT NULL DEFAULT 0,
  leave_type TEXT NOT NULL DEFAULT 'paid',
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reviewed_by_user_id INTEGER,
  reviewed_at TEXT,
  rejection_reason TEXT,
  created_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS leave_resource_idx ON leave_requests(resource_id, start_date);
CREATE INDEX IF NOT EXISTS leave_status_idx ON leave_requests(status);
CREATE TABLE IF NOT EXISTS invoice_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  field TEXT NOT NULL,
  value_before TEXT,
  value_after TEXT,
  by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS invedit_invoice_idx ON invoice_edits(invoice_id);
CREATE TABLE IF NOT EXISTS campaign_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  prospects_created INTEGER NOT NULL DEFAULT 0,
  prospects_matched INTEGER NOT NULL DEFAULT 0,
  contacts_created INTEGER NOT NULL DEFAULT 0,
  targets_created INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  rows_failed INTEGER NOT NULL DEFAULT 0,
  by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS campaign_import_campaign_idx ON campaign_imports(campaign_id);

-- M71: cold targets. One row per person imported into a campaign, worked by
-- the leadgen team and promoted into a prospect on a positive response.
CREATE TABLE IF NOT EXISTS campaign_targets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  company_name TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  designation TEXT,
  email TEXT,
  mobile TEXT,
  linkedin TEXT,
  location TEXT,
  insight TEXT,
  remarks TEXT,
  owner_user_id INTEGER,
  status TEXT NOT NULL DEFAULT 'new',
  touch_count INTEGER NOT NULL DEFAULT 0,
  last_touch_at TEXT,
  next_touch_date TEXT,
  parked_reason TEXT,
  promoted_prospect_id INTEGER,
  promoted_at TEXT,
  deactivated_at TEXT,
  deactivated_by_user_id INTEGER,
  deactivated_reason TEXT,
  created_by_user_id INTEGER,
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS target_campaign_idx ON campaign_targets(campaign_id);
CREATE INDEX IF NOT EXISTS target_owner_idx ON campaign_targets(owner_user_id);
CREATE INDEX IF NOT EXISTS target_status_idx ON campaign_targets(status);

-- M71: who promoted, moved, deactivated or deleted what. Append-only. A hard
-- delete destroys the row, so entity_label keeps a readable name.
CREATE TABLE IF NOT EXISTS leadgen_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  entity_label TEXT,
  reason TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS leadgen_audit_entity_idx ON leadgen_audit_log(entity, entity_id);
CREATE INDEX IF NOT EXISTS leadgen_audit_created_idx ON leadgen_audit_log(created_at);

-- Reporting API audit trail. Append-only; see lib/reporting/audit.ts.
CREATE TABLE IF NOT EXISTS reporting_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  token_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  status INTEGER NOT NULL,
  result_code TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  cache_hit INTEGER NOT NULL DEFAULT 0,
  params_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS reporting_audit_created_idx ON reporting_audit_log(created_at);
CREATE INDEX IF NOT EXISTS reporting_audit_token_idx ON reporting_audit_log(token_id, created_at);
`;
