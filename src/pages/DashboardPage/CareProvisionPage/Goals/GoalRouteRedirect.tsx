import { Navigate, useParams } from "react-router-dom";

// The separate goal page is retired: a goal is added and edited in the goal modal over the list. Its
// old addresses still land on that list, with the modal open for the goal they named.
export const GoalRouteRedirect = () => {
  const { goalId } = useParams<{ goalId: string }>();
  const search = goalId ? `?edit=${encodeURIComponent(goalId)}` : "";
  return <Navigate to={`..${search}`} relative="path" replace />;
};

export default GoalRouteRedirect;
