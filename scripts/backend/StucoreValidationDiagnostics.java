import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.noncore.assessment.exception.GlobalExceptionHandler;
import com.noncore.assessment.util.ApiResponse;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Validation;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.core.MethodParameter;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.validation.BindException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

public class StucoreValidationDiagnostics {
    public record Form(@Size(min = 2, message = "标题至少两个字符") String title) {}

    public static void main(String[] args) throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(GlobalExceptionHandler.class);
        Level previousLevel = logger.getLevel();
        boolean previousAdditive = logger.isAdditive();
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        logger.setLevel(Level.WARN);
        logger.setAdditive(false);
        logger.addAppender(logs);

        try (var factory = Validation.buildDefaultValidatorFactory()) {
            var handler = new GlobalExceptionHandler(null);
            var form = new Form("A");
            var binding = new BeanPropertyBindingResult(form, "form");
            binding.addError(new FieldError("form", "title", "A", false,
                    new String[]{"Size"}, null, "标题至少两个字符"));
            var parameter = new MethodParameter(Form.class.getDeclaredConstructor(String.class), 0);
            var fields = Map.of("title", "标题至少两个字符");

            check(logs, handler.handleValidationException(new MethodArgumentNotValidException(parameter, binding)),
                    422, "参数验证失败", fields, "参数验证失败: 错误数=1");
            check(logs, handler.handleBindException(new BindException(binding)),
                    422, "参数绑定失败", fields, "参数绑定失败: 错误数=1");
            var violations = factory.getValidator().validate(form);
            check(logs, handler.handleConstraintViolationException(new ConstraintViolationException(violations)),
                    422, "约束验证失败", fields, "约束验证失败: 错误数=1");
            check(logs, handler.handleTypeMismatchException(
                            new MethodArgumentTypeMismatchException("draft", Integer.class, "page", parameter, null)),
                    400, "参数 'page' 类型错误，期望 Integer 类型", null, "参数类型不匹配");
            check(logs, handler.handleTypeMismatchException(
                            new MethodArgumentTypeMismatchException("draft", null, "page", parameter, null)),
                    400, "参数 'page' 类型错误，期望 未知类型 类型", null, "参数类型不匹配");

            require(factory.getValidator().validate(new Form("示例")).isEmpty(), "有效参数");
            require(logs.list.isEmpty(), "有效参数不产生该处理器日志");
            System.out.println("参数校验：5 条诊断和回复断言、1 条正常校验断言均通过");
        } finally {
            logger.detachAppender(logs);
            logger.setLevel(previousLevel);
            logger.setAdditive(previousAdditive);
            logs.stop();
        }
    }

    private static void check(ListAppender<ILoggingEvent> logs, ResponseEntity<ApiResponse<Object>> response,
                              int code, String message, Map<String, String> data, String logMessage) {
        var body = response.getBody();
        require(response.getStatusCode().value() == 400, "HTTP 状态");
        require(body != null && body.getCode() == code && message.equals(body.getMessage())
                && java.util.Objects.equals(data, body.getData()), "业务响应");
        require(logs.list.size() == 1, "日志条数");
        var entry = logs.list.get(0);
        require(entry.getLevel() == Level.WARN && logMessage.equals(entry.getFormattedMessage())
                && entry.getThrowableProxy() == null, "日志仅包含预期类别与计数");
        logs.list.clear();
    }

    private static void require(boolean passed, String label) {
        if (!passed) throw new AssertionError(label);
    }
}
