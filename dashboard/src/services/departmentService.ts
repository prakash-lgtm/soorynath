import { supabase } from './supabaseClient';
import type { Department } from '../types';

export class DepartmentService {
  /**
   * Lists departments visible to the current user (Admin sees all; Department/Operator sees own).
   */
  static async getDepartments(): Promise<Department[]> {
    const { data, error } = await supabase
      .from('departments')
      .select('*')
      .order('department_name', { ascending: true });

    if (error) {
      throw new Error(error.message);
    }

    return (data as Department[]) || [];
  }

  /**
   * Admin: Create a new department via secure RPC.
   */
  static async createDepartment(payload: {
    code: string;
    name: string;
    description?: string;
  }): Promise<Department> {
    const { data, error } = await supabase.rpc('admin_create_department', {
      p_code: payload.code,
      p_name: payload.name,
      p_description: payload.description || null,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data?.success || !data?.department) {
      throw new Error(data?.error || 'Failed to create department.');
    }

    return data.department as Department;
  }

  /**
   * Admin: Update department name/description.
   */
  static async updateDepartment(
    departmentId: string,
    payload: { name: string; description?: string }
  ): Promise<Department> {
    const { data, error } = await supabase.rpc('admin_update_department', {
      p_department_id: departmentId,
      p_name: payload.name,
      p_description: payload.description || null,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data?.success || !data?.department) {
      throw new Error(data?.error || 'Failed to update department.');
    }

    return data.department as Department;
  }

  /**
   * Admin: Activate or deactivate a department.
   */
  static async setDepartmentStatus(departmentId: string, isActive: boolean): Promise<Department> {
    const { data, error } = await supabase.rpc('admin_set_department_status', {
      p_department_id: departmentId,
      p_is_active: isActive,
    });

    if (error) {
      throw new Error(error.message);
    }

    if (!data?.success || !data?.department) {
      throw new Error(data?.error || 'Failed to update department status.');
    }

    return data.department as Department;
  }

  /**
   * Admin: Provision a dedicated Department login account via Edge Function.
   */
  static async provisionDepartmentLogin(payload: {
    department_id: string;
    full_name: string;
    email: string;
    initial_password: string;
  }): Promise<{ success: boolean; user_id?: string; employee_id?: string; error?: string }> {
    const { data, error } = await supabase.functions.invoke('create-operator', {
      body: {
        action: 'create',
        system_role: 'DEPARTMENT',
        department_id: payload.department_id,
        full_name: payload.full_name,
        email: payload.email,
        initial_password: payload.initial_password,
        must_change_password: true,
      },
    });

    if (error) {
      return { success: false, error: error.message };
    }
    if (!data?.success) {
      return { success: false, error: data?.error || 'Failed to provision department login.' };
    }

    return {
      success: true,
      user_id: data.user_id,
      employee_id: data.employee_id,
    };
  }
}
