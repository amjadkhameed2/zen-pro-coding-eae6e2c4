export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      api_keys: {
        Row: {
          api_key: string
          cooldown_until: string | null
          created_at: string
          created_by: string | null
          fail_count: number
          id: string
          is_active: boolean
          label: string
          last_error: string | null
          last_used_at: string | null
          priority: number
          provider: string
          updated_at: string
          usage_count: number
        }
        ComputedFields: never
        Insert: {
          api_key: string
          cooldown_until?: string | null
          created_at?: string
          created_by?: string | null
          fail_count?: number
          id?: string
          is_active?: boolean
          label: string
          last_error?: string | null
          last_used_at?: string | null
          priority?: number
          provider: string
          updated_at?: string
          usage_count?: number
        }
        Update: {
          api_key?: string
          cooldown_until?: string | null
          created_at?: string
          created_by?: string | null
          fail_count?: number
          id?: string
          is_active?: boolean
          label?: string
          last_error?: string | null
          last_used_at?: string | null
          priority?: number
          provider?: string
          updated_at?: string
          usage_count?: number
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          metadata: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id: string
        }
        Update: {
          action?: string
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          metadata?: Json | null
          user_id?: string
        }
        Relationships: []
      }
      case_documents: {
        Row: {
          case_id: string
          created_at: string
          deid_stats: Json | null
          deid_text: string | null
          doc_type: string | null
          filename: string
          filtered_text: string | null
          id: string
          mime_type: string
          ocr_error: string | null
          ocr_pages: number | null
          ocr_review: Json | null
          ocr_source: string | null
          ocr_status: string
          ocr_text: string | null
          page_count: number | null
          size_bytes: number | null
          storage_path: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          deid_stats?: Json | null
          deid_text?: string | null
          doc_type?: string | null
          filename: string
          filtered_text?: string | null
          id?: string
          mime_type: string
          ocr_error?: string | null
          ocr_pages?: number | null
          ocr_review?: Json | null
          ocr_source?: string | null
          ocr_status?: string
          ocr_text?: string | null
          page_count?: number | null
          size_bytes?: number | null
          storage_path: string
          updated_at?: string
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          deid_stats?: Json | null
          deid_text?: string | null
          doc_type?: string | null
          filename?: string
          filtered_text?: string | null
          id?: string
          mime_type?: string
          ocr_error?: string | null
          ocr_pages?: number | null
          ocr_review?: Json | null
          ocr_source?: string | null
          ocr_status?: string
          ocr_text?: string | null
          page_count?: number | null
          size_bytes?: number | null
          storage_path?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "case_documents_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      cases: {
        Row: {
          created_at: string
          date_of_service: string | null
          document_number: string | null
          id: string
          notes: string | null
          patient_ref: string | null
          payer: string | null
          practice: string | null
          specialty: string | null
          status: Database["public"]["Enums"]["case_status"]
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          date_of_service?: string | null
          document_number?: string | null
          id?: string
          notes?: string | null
          patient_ref?: string | null
          payer?: string | null
          practice?: string | null
          specialty?: string | null
          status?: Database["public"]["Enums"]["case_status"]
          title: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          date_of_service?: string | null
          document_number?: string | null
          id?: string
          notes?: string | null
          patient_ref?: string | null
          payer?: string | null
          practice?: string | null
          specialty?: string | null
          status?: Database["public"]["Enums"]["case_status"]
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      chat_messages: {
        Row: {
          case_id: string
          content: string
          created_at: string
          id: string
          metadata: Json | null
          role: Database["public"]["Enums"]["msg_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          content: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role: Database["public"]["Enums"]["msg_role"]
          user_id: string
        }
        Update: {
          case_id?: string
          content?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          role?: Database["public"]["Enums"]["msg_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      claim_outcomes: {
        Row: {
          case_id: string
          created_at: string
          era: Json | null
          id: string
          outcome: string
          signals: NonNullable<Json>
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          era?: Json | null
          id?: string
          outcome: string
          signals?: NonNullable<Json>
          source: string
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          era?: Json | null
          id?: string
          outcome?: string
          signals?: NonNullable<Json>
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "claim_outcomes_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      coding_memory: {
        Row: {
          age_band: string | null
          context_hash: string
          cpt_set: string[]
          cpt_year: number
          denied_count: number
          effective_year: number
          first_seen: string
          gender: string | null
          icd_fiscal_year: number
          icd_set: string[]
          id: string
          key_hash: string
          key_string: string
          kind: string
          last_carc: Json | null
          last_seen: string
          paid_count: number
          payer: string | null
          plan_type: string | null
          pos: string | null
          snomed_set: string[]
          valid_until: string
        }
        ComputedFields: never
        Insert: {
          age_band?: string | null
          context_hash: string
          cpt_set?: string[]
          cpt_year: number
          denied_count?: number
          effective_year: number
          first_seen?: string
          gender?: string | null
          icd_fiscal_year: number
          icd_set?: string[]
          id?: string
          key_hash: string
          key_string: string
          kind: string
          last_carc?: Json | null
          last_seen?: string
          paid_count?: number
          payer?: string | null
          plan_type?: string | null
          pos?: string | null
          snomed_set?: string[]
          valid_until: string
        }
        Update: {
          age_band?: string | null
          context_hash?: string
          cpt_set?: string[]
          cpt_year?: number
          denied_count?: number
          effective_year?: number
          first_seen?: string
          gender?: string | null
          icd_fiscal_year?: number
          icd_set?: string[]
          id?: string
          key_hash?: string
          key_string?: string
          kind?: string
          last_carc?: Json | null
          last_seen?: string
          paid_count?: number
          payer?: string | null
          plan_type?: string | null
          pos?: string | null
          snomed_set?: string[]
          valid_until?: string
        }
        Relationships: []
      }
      coding_reports: {
        Row: {
          case_id: string
          created_at: string
          gaps: Json | null
          id: string
          model: string | null
          overall_confidence: string | null
          report: NonNullable<Json>
          user_id: string
          validation: Json | null
          version: number
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          gaps?: Json | null
          id?: string
          model?: string | null
          overall_confidence?: string | null
          report: NonNullable<Json>
          user_id: string
          validation?: Json | null
          version?: number
        }
        Update: {
          case_id?: string
          created_at?: string
          gaps?: Json | null
          id?: string
          model?: string | null
          overall_confidence?: string | null
          report?: NonNullable<Json>
          user_id?: string
          validation?: Json | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "coding_reports_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_checks: {
        Row: {
          case_id: string
          created_at: string
          id: string
          report_version: number | null
          result: NonNullable<Json>
          turso_available: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          id?: string
          report_version?: number | null
          result: NonNullable<Json>
          turso_available?: boolean
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          id?: string
          report_version?: number | null
          result?: NonNullable<Json>
          turso_available?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_checks_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      era_reviews: {
        Row: {
          case_id: string
          created_at: string
          denial_reason: string | null
          era_text: string
          id: string
          model: string | null
          suggestions: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          denial_reason?: string | null
          era_text: string
          id?: string
          model?: string | null
          suggestions: NonNullable<Json>
          user_id: string
        }
        Update: {
          case_id?: string
          created_at?: string
          denial_reason?: string | null
          era_text?: string
          id?: string
          model?: string | null
          suggestions?: NonNullable<Json>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "era_reviews_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      extracted_data: {
        Row: {
          case_id: string
          created_at: string
          data: NonNullable<Json>
          id: string
          model: string | null
          user_id: string
          version: number
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          data: NonNullable<Json>
          id?: string
          model?: string | null
          user_id: string
          version?: number
        }
        Update: {
          case_id?: string
          created_at?: string
          data?: NonNullable<Json>
          id?: string
          model?: string | null
          user_id?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "extracted_data_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      icd10_excludes1: {
        Row: {
          active: boolean
          code: string
          excludes: string
          id: number
          note: string | null
          pack_id: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          excludes: string
          id?: number
          note?: string | null
          pack_id?: string | null
        }
        Update: {
          active?: boolean
          code?: string
          excludes?: string
          id?: number
          note?: string | null
          pack_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "icd10_excludes1_pack_id_fkey"
            columns: ["pack_id"]
            isOneToOne: false
            referencedRelation: "upgrade_packs"
            referencedColumns: ["id"]
          },
        ]
      }
      payer_policy_cache: {
        Row: {
          cache_key: string
          expires_at: string
          fetched_at: string
          payload: NonNullable<Json>
          source_dates: Json | null
          version_hash: string | null
        }
        ComputedFields: never
        Insert: {
          cache_key: string
          expires_at: string
          fetched_at?: string
          payload: NonNullable<Json>
          source_dates?: Json | null
          version_hash?: string | null
        }
        Update: {
          cache_key?: string
          expires_at?: string
          fetched_at?: string
          payload?: NonNullable<Json>
          source_dates?: Json | null
          version_hash?: string | null
        }
        Relationships: []
      }
      phi_token_vault: {
        Row: {
          case_id: string
          ciphertext: string
          created_at: string
          iv: string
          key_version: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          ciphertext: string
          created_at?: string
          iv: string
          key_version?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          case_id?: string
          ciphertext?: string
          created_at?: string
          iv?: string
          key_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "phi_token_vault_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: true
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
        ]
      }
      practices: {
        Row: {
          created_at: string
          id: string
          name: string
          share_within_practice: boolean
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          name: string
          share_within_practice?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          share_within_practice?: boolean
        }
        Relationships: []
      }
      profiles: {
        Row: {
          approval_status: Database["public"]["Enums"]["approval_status"]
          approved_at: string | null
          approved_by: string | null
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          practice: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approval_status?: Database["public"]["Enums"]["approval_status"]
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          practice?: string | null
          updated_at?: string
        }
        Update: {
          approval_status?: Database["public"]["Enums"]["approval_status"]
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          practice?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      prompt_overrides: {
        Row: {
          active: boolean
          content: string
          key: string
          pack_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          content: string
          key: string
          pack_id?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          content?: string
          key?: string
          pack_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "prompt_overrides_pack_id_fkey"
            columns: ["pack_id"]
            isOneToOne: false
            referencedRelation: "upgrade_packs"
            referencedColumns: ["id"]
          },
        ]
      }
      rule_packs: {
        Row: {
          active: boolean
          created_at: string
          data: NonNullable<Json>
          id: string
          kind: string
          pack_id: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          data: NonNullable<Json>
          id?: string
          kind: string
          pack_id?: string | null
        }
        Update: {
          active?: boolean
          created_at?: string
          data?: NonNullable<Json>
          id?: string
          kind?: string
          pack_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "rule_packs_pack_id_fkey"
            columns: ["pack_id"]
            isOneToOne: false
            referencedRelation: "upgrade_packs"
            referencedColumns: ["id"]
          },
        ]
      }
      search_cache: {
        Row: {
          created_at: string
          expires_at: string
          hit_count: number
          query: string
          query_hash: string
          results: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at?: string
          hit_count?: number
          query: string
          query_hash: string
          results: NonNullable<Json>
        }
        Update: {
          created_at?: string
          expires_at?: string
          hit_count?: number
          query?: string
          query_hash?: string
          results?: NonNullable<Json>
        }
        Relationships: []
      }
      snomed_cache: {
        Row: {
          canonical: string
          fetched_at: string
          icd10: Json | null
          snomed: string | null
          source: string
          term_key: string
        }
        ComputedFields: never
        Insert: {
          canonical: string
          fetched_at?: string
          icd10?: Json | null
          snomed?: string | null
          source: string
          term_key: string
        }
        Update: {
          canonical?: string
          fetched_at?: string
          icd10?: Json | null
          snomed?: string | null
          source?: string
          term_key?: string
        }
        Relationships: []
      }
      system_config: {
        Row: {
          is_secret: boolean
          key: string
          updated_at: string
          updated_by: string | null
          value: string | null
        }
        ComputedFields: never
        Insert: {
          is_secret?: boolean
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Update: {
          is_secret?: boolean
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: string | null
        }
        Relationships: []
      }
      upgrade_packs: {
        Row: {
          applied_at: string | null
          created_at: string
          error: string | null
          filename: string
          id: string
          kind: string
          manifest: Json | null
          name: string
          sha256: string
          size_bytes: number
          status: string
          storage_path: string
          summary: Json | null
          uploaded_by: string | null
          version: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          created_at?: string
          error?: string | null
          filename: string
          id?: string
          kind?: string
          manifest?: Json | null
          name: string
          sha256: string
          size_bytes: number
          status: string
          storage_path: string
          summary?: Json | null
          uploaded_by?: string | null
          version: string
        }
        Update: {
          applied_at?: string | null
          created_at?: string
          error?: string | null
          filename?: string
          id?: string
          kind?: string
          manifest?: Json | null
          name?: string
          sha256?: string
          size_bytes?: number
          status?: string
          storage_path?: string
          summary?: Json | null
          uploaded_by?: string | null
          version?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      can_read_shared_case: { Args: { _case_id: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_approved: { Args: { _user_id: string }; Returns: boolean }
      record_coding_outcome: {
        Args: {
          _age_band: string
          _carc: Json
          _context_hash: string
          _cpt: string[]
          _cpt_year: number
          _gender: string
          _icd: string[]
          _icd_fy: number
          _key_hash: string
          _key_string: string
          _kind: string
          _payer: string
          _plan_type: string
          _pos: string
          _snomed: string[]
          _valid_until: string
        }
        Returns: undefined
      }
      same_practice_sharing: { Args: { _owner: string }; Returns: boolean }
    }
    Enums: {
      app_role: "admin" | "auditor" | "coder"
      approval_status: "pending" | "approved" | "rejected"
      case_status: "draft" | "processing" | "coded" | "reviewed" | "exported"
      msg_role: "user" | "assistant" | "system"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "auditor", "coder"],
      approval_status: ["pending", "approved", "rejected"],
      case_status: ["draft", "processing", "coded", "reviewed", "exported"],
      msg_role: ["user", "assistant", "system"],
    },
  },
} as const
