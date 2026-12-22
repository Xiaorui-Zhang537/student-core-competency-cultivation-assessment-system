package com.noncore.assessment.controller;

import com.noncore.assessment.exception.BusinessException;
import com.noncore.assessment.exception.ErrorCode;
import com.noncore.assessment.service.AiModelCatalogReader;
import com.noncore.assessment.util.ApiResponse;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static com.noncore.assessment.service.AiModelRegistryService.*;

@RestController
public class AiModelCatalogController {
    private final AiModelCatalogReader catalog;

    public AiModelCatalogController(AiModelCatalogReader catalog) {
        this.catalog = catalog;
    }

    @GetMapping("/ai/models")
    @PreAuthorize("hasAnyRole('STUDENT', 'TEACHER')")
    public ApiResponse<AiModelCatalogReader.Catalog> models(
            @RequestParam(defaultValue = SURFACE_ASSISTANT) String surface, Authentication authentication) {
        if (!catalog.supportsSurface(surface)) {
            throw new BusinessException(ErrorCode.INVALID_PARAMETER, "不支持的模型使用场景");
        }
        boolean teacher = authentication.getAuthorities().stream()
                .anyMatch(authority -> authority.getAuthority().equals("ROLE_TEACHER"));
        if (SURFACE_GRADING.equals(surface) && !teacher) {
            throw new BusinessException(ErrorCode.PERMISSION_DENIED, "批改模型列表仅向教师开放");
        }
        return ApiResponse.success(catalog.read(surface, teacher ? AUDIENCE_TEACHER : AUDIENCE_STUDENT));
    }

    @GetMapping("/admin/ai/models/visibility")
    @PreAuthorize("hasRole('ADMIN')")
    public ApiResponse<AiModelCatalogReader.AdminCatalog> visibility() {
        return ApiResponse.success(catalog.readAdmin());
    }

    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<ApiResponse<Void>> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(ApiResponse.error(ErrorCode.SYSTEM_ERROR.getCode(), "模型可见性配置暂不可读取"));
    }
}
